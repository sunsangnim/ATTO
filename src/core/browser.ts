import { mkdirSync, rmSync } from 'node:fs';
import { chromium, type BrowserContext, type Frame, type Page } from 'playwright-core';

/** 사이트에 들어가도 되는지 사용자에게 묻는다 */
export type Permit = (origin: string) => Promise<boolean>;
export interface Screenshot { data: Buffer; url: string }

const originOf = (url: string) => { try { return new URL(url).origin; } catch { return 'null'; } };
const isWeb = (url: string) => /^https?:\/\//i.test(url);

/** 앱 전용 프로필로 크롬 하나를 띄우고 AI마다 탭을 따로 준다. 평소 쓰는 크롬의 로그인에는 닿지 않는다. */
export class Browser {
  private context?: Promise<BrowserContext>;
  private closing: Promise<unknown> = Promise.resolve();
  private sessions = new Set<BrowserSession>();
  constructor(private o: { profile: string; args?: () => string[]; headless?: boolean }) {}

  session(permit: Permit): BrowserSession {
    const s = new BrowserSession(this, permit);
    this.sessions.add(s);
    return s;
  }

  async newPage(): Promise<Page> {
    this.context ??= this.launch();
    try { return await (await this.context).newPage(); } catch (e) { this.context = undefined; throw e; }
  }

  private async launch(): Promise<BrowserContext> {
    await this.closing;
    // 앞서 연 사이트의 쿠키와 저장 내용을 다음 사이트가 볼 수 없게 매번 새 프로필로 시작한다
    rmSync(this.o.profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    mkdirSync(this.o.profile, { recursive: true });
    const c = await chromium.launchPersistentContext(this.o.profile, {
      channel: 'chrome', chromiumSandbox: true, headless: !!this.o.headless, viewport: null, acceptDownloads: false, 
      // iframe이 다른 프로세스로 나뉘면 뜨자마자 하는 이동을 놓칠 수 있어서 한 프로세스에서 돌린다.
      // 매번 비우는 앱 전용 프로필에 크롬 샌드박스도 켜 두므로 프로세스 분리보다 승인 검사를 빠짐없이 하는 쪽을 택한다
      args: ['--disable-site-isolation-trials', ...(this.o.args?.() ?? [])],
    }).catch((e) => { this.context = undefined; throw new Error(`크롬을 열지 못했어요: ${(e as Error).message.split('\n')[0]}`); });
    c.on('close', () => { this.context = undefined; });
    // 새 탭으로 여는 링크도 같은 탭에서 열어 승인 검사를 거치게 한다
    await c.addInitScript(() => {
      document.addEventListener('click', (e) => { const a = (e.target as Element | null)?.closest?.('a[target],area[target]'); if (a) a.setAttribute('target', '_self'); }, true);
      window.open = (u) => { if (u) location.href = String(u); return null; };
    });
    await c.route('**/*', async (route) => {
      const req = route.request();
      if (!req.isNavigationRequest()) return route.continue();
      let page: Page | undefined;
      let main = true;
      try { page = req.frame().page(); main = req.frame() === page.mainFrame(); } catch { /* 아직 탭에 붙지 않은 새 창 */ }
      const s = [...this.sessions].find((x) => x.owns(page));
      // 페이지에 끼워 넣은 사이트는 묻지 않고, 이미 허락한 곳만 연다
      if (!main) return (s && (await s.granted(req.url())) ? route.continue() : route.abort('blockedbyclient')).catch(() => {});
      if (s && (await s.allowed(req.url()))) return route.continue().catch(() => {});
      return route.abort('blockedbyclient').catch(() => {});
    });
    return c;
  }

  async drop(s: BrowserSession) {
    this.sessions.delete(s);
    if (this.sessions.size || !this.context) return;
    const c = this.context;
    this.context = undefined;
    this.closing = c.then((x) => x.close()).catch(() => {});
    await this.closing;
  }
  async closeAll() { this.sessions.clear(); const c = this.context; this.context = undefined; await c?.then((x) => x.close()).catch(() => {}); }
}

export class BrowserSession {
  private page?: Page;
  private opening?: Promise<Page>;
  /** 허락받지 않은 곳에 들른 적이 있는지. 다시 돌아와도 내용을 넘기지 않는다 */
  private taint = 0;
  private seen = 0;
  private queue: Promise<unknown> = Promise.resolve();
  /** 한 탭의 동작은 순서대로 한다. 겹치면 한쪽의 정리가 다른 쪽의 검사를 지울 수 있다 */
  private inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }
  private origins = new Map<string, Promise<boolean>>();
  private logs: string[] = [];
  constructor(private browser: Browser, private permit: Permit) {}

  owns(page?: Page) { return !!page && page === this.page; }

  /** 같은 사이트는 이 호출 동안 한 번만 묻는다. 거부하면 다시 묻지 않는다. */
  allowed(url: string): Promise<boolean> {
    if (url === 'about:blank') return Promise.resolve(true);
    if (!isWeb(url)) return Promise.resolve(false);
    const origin = originOf(url);
    const known = this.origins.get(origin) ?? this.permit(origin);
    this.origins.set(origin, known);
    return known;
  }

  /** 묻지 않고, 이미 허락한 사이트인지만 본다. about:, data: 같은 내부 주소는 통과한다 */
  async granted(url: string): Promise<boolean> {
    return !isWeb(url) || ((await this.origins.get(originOf(url))) ?? false);
  }
  /** 앞에서 막지 못한 것이 있을 때를 위해, 내용을 넘기기 전에 끼워 넣은 화면까지 다시 확인한다 */
  private async checkFrames(p: Page) {
    const bad = await Promise.all(p.frames().map(async (f) => !(await this.granted(f.url()))));
    if (this.taint !== this.seen || bad.includes(true)) {
      await this.wipe(p);
      throw new Error('허락받지 않은 사이트가 페이지 안에 들어 있어서 닫았어요');
    }
  }

  private tab(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return Promise.resolve(this.page);
    this.opening ??= this.prepare().finally(() => { this.opening = undefined; });
    return this.opening;
  }
  /** 보호 장치를 다 단 뒤에만 탭을 내준다. 실패하면 탭을 닫는다 */
  private async prepare(): Promise<Page> {
    const p = await this.browser.newPage();
    try {
      await this.guard(p, p);
      p.on('framenavigated', (f) => {
        void this.granted(f.url()).then((ok) => { if (!ok) this.taint++; });
        // 다른 프로세스로 옮겨 간 iframe은 따로 붙어야 이후 이동을 막을 수 있다
        if (f !== p.mainFrame()) void this.guard(p, f).catch(() => {});
      });
      p.setDefaultTimeout(10_000);
      p.on('console', (m) => { if (m.type() === 'error') this.log(m.text()); });
      p.on('pageerror', (e) => this.log(e.message));
    } catch (e) { await p.close().catch(() => {}); throw e; }
    this.page = p;
    return p;
  }
  /** 리다이렉트는 playwright의 route를 거치지 않아서, 크롬에서 직접 한 단계씩 멈춰 확인한다 */
  private async guard(p: Page, target: Page | Frame) {
    // 부모와 같은 프로세스의 iframe이면 여기서 실패하고, 그때는 부모 쪽 보호가 맡는다
    const cdp = await p.context().newCDPSession(target);
    const main = target === p ? (await cdp.send('Page.getFrameTree')).frameTree.frame.id : '';
    cdp.on('Fetch.requestPaused', (e) => {
      const ok = e.frameId === main ? this.allowed(e.request.url) : this.granted(e.request.url);
      void ok.catch(() => false).then((yes) => (yes
        ? cdp.send('Fetch.continueRequest', { requestId: e.requestId })
        : cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' }))).catch(() => {});
    });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document' }] });
  }
  /** 허락받지 않은 곳에서 나온 콘솔 기록까지 지우고 빈 화면으로 돌린다 */
  private async wipe(p: Page) {
    // 막힌 직후에는 크롬의 오류 화면이 뒤늦게 열리며 이동이 끊길 수 있다
    let clean = false;
    for (let i = 0; i < 5 && !clean; i++) {
      await p.waitForTimeout(150);
      clean = await p.goto('about:blank').then(() => true, () => false);
    }
    // 비우지 못하면 탭을 버린다. 다음 동작은 새 탭에서 한다
    if (!clean) await p.close().catch(() => {});
    this.logs = [];
    this.seen = this.taint;
  }
  private log(t: string) { this.logs.push(t.slice(0, 300)); this.logs = this.logs.slice(-20); }

  /** 리다이렉트로 허락받지 않은 사이트에 갔으면 내용을 넘기지 않는다 */
  private async settle(p: Page) {
    await p.waitForTimeout(400);
    await Promise.all(this.origins.values());
    await p.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => {});
    if (p.url().startsWith('chrome-error:')) { await this.wipe(p); throw new Error('페이지를 열지 못했어요'); }
    if (!(await this.allowed(p.url()))) {
      await this.wipe(p);
      throw new Error('사용자가 이 사이트를 거부했어요. 우회하지 마');
    }
    await this.checkFrames(p);
  }

  open(url: string): Promise<string> { return this.inTurn(() => this.doOpen(url)); }
  private async doOpen(url: string): Promise<string> {
    if (!isWeb(url)) throw new Error('http, https 주소만 열 수 있어요');
    if (!(await this.allowed(url))) throw new Error('사용자가 이 사이트를 거부했어요. 우회하지 마');
    const p = await this.tab();
    this.logs = [];
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(async (e) => { await this.wipe(p); throw new Error(`페이지를 열지 못했어요: ${(e as Error).message.split('\n')[0]}`); });
    return this.doRead();
  }

  read(): Promise<string> { return this.inTurn(() => this.doRead()); }
  private async doRead(): Promise<string> {
    const p = await this.tab();
    await this.settle(p);
    const tree = await p.ariaSnapshot({ mode: 'ai' });
    await this.checkFrames(p);
    return `주소: ${p.url()}\n제목: ${await p.title()}\n${this.logs.length ? `콘솔 오류:\n${this.logs.join('\n')}\n` : ''}\n${tree}`;
  }

  private target(p: Page, ref: string) {
    if (!/^\w+$/.test(ref)) throw new Error('ref는 화면 내용에 나온 값이어야 해요');
    return p.locator(`aria-ref=${ref}`);
  }
  click(ref: string): Promise<string> { return this.inTurn(() => this.doClick(ref)); }
  private async doClick(ref: string): Promise<string> {
    const p = await this.tab();
    await this.settle(p);
    await this.target(p, ref).click();
    return this.doRead();
  }
  type(ref: string, text: string, submit: boolean): Promise<string> { return this.inTurn(() => this.doType(ref, text, submit)); }
  private async doType(ref: string, text: string, submit: boolean): Promise<string> {
    const p = await this.tab();
    await this.settle(p);
    const t = this.target(p, ref);
    if ((await t.getAttribute('type'))?.toLowerCase() === 'password') throw new Error('비밀번호 칸에는 입력할 수 없어요');
    await t.fill(text);
    if (submit) await t.press('Enter');
    return this.doRead();
  }
  screenshot(): Promise<Screenshot> { return this.inTurn(() => this.doScreenshot()); }
  private async doScreenshot(): Promise<Screenshot> {
    const p = await this.tab();
    await this.settle(p);
    const data = await p.screenshot({ type: 'png' });
    await this.checkFrames(p);
    return { data, url: p.url() };
  }
  async close() {
    await this.page?.close().catch(() => {});
    await this.browser.drop(this);
  }
}

import { mkdirSync } from 'node:fs';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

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
    mkdirSync(this.o.profile, { recursive: true });
    const c = await chromium.launchPersistentContext(this.o.profile, {
      channel: 'chrome', headless: !!this.o.headless, viewport: null, acceptDownloads: false, args: this.o.args?.() ?? [],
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
      if (!main) return route.continue();
      const s = [...this.sessions].find((x) => x.owns(page));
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

  private async tab(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page;
    this.page = await this.browser.newPage();
    this.page.setDefaultTimeout(10_000);
    this.page.on('console', (m) => { if (m.type() === 'error') this.log(m.text()); });
    this.page.on('pageerror', (e) => this.log(e.message));
    return this.page;
  }
  private log(t: string) { this.logs.push(t.slice(0, 300)); this.logs = this.logs.slice(-20); }

  /** 리다이렉트로 허락받지 않은 사이트에 갔으면 내용을 넘기지 않는다 */
  private async settle(p: Page) {
    await p.waitForTimeout(400);
    await Promise.all(this.origins.values());
    await p.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => {});
    if (p.url().startsWith('chrome-error:')) throw new Error('페이지를 열지 못했어요');
    if (!(await this.allowed(p.url()))) {
      await p.goto('about:blank');
      throw new Error('사용자가 이 사이트를 거부했어요. 우회하지 마');
    }
  }

  async open(url: string): Promise<string> {
    if (!isWeb(url)) throw new Error('http, https 주소만 열 수 있어요');
    if (!(await this.allowed(url))) throw new Error('사용자가 이 사이트를 거부했어요. 우회하지 마');
    const p = await this.tab();
    this.logs = [];
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch((e) => { throw new Error(`페이지를 열지 못했어요: ${(e as Error).message.split('\n')[0]}`); });
    return this.read();
  }

  async read(): Promise<string> {
    const p = await this.tab();
    await this.settle(p);
    const tree = await p.ariaSnapshot({ mode: 'ai' });
    return `주소: ${p.url()}\n제목: ${await p.title()}\n${this.logs.length ? `콘솔 오류:\n${this.logs.join('\n')}\n` : ''}\n${tree}`;
  }

  private target(p: Page, ref: string) {
    if (!/^\w+$/.test(ref)) throw new Error('ref는 화면 내용에 나온 값이어야 해요');
    return p.locator(`aria-ref=${ref}`);
  }
  async click(ref: string): Promise<string> {
    const p = await this.tab();
    await this.settle(p);
    await this.target(p, ref).click();
    return this.read();
  }
  async type(ref: string, text: string, submit: boolean): Promise<string> {
    const p = await this.tab();
    await this.settle(p);
    const t = this.target(p, ref);
    if ((await t.getAttribute('type'))?.toLowerCase() === 'password') throw new Error('비밀번호 칸에는 입력할 수 없어요');
    await t.fill(text);
    if (submit) await t.press('Enter');
    return this.read();
  }
  async screenshot(): Promise<Screenshot> {
    const p = await this.tab();
    await this.settle(p);
    return { data: await p.screenshot({ type: 'png' }), url: p.url() };
  }
  async close() {
    await this.page?.close().catch(() => {});
    await this.browser.drop(this);
  }
}

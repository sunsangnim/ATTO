import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Browser } from '../src/core/browser';

let dir: string, browser: Browser, good: string, bad: string;
const hits: string[] = [];
const servers: http.Server[] = [];
const serve = async (fn: http.RequestListener) => {
  const s = http.createServer(fn);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'aim-chrome-'));
  browser = new Browser({ profile: join(dir, 'p'), headless: true });
  bad = await serve((q, r) => { hits.push(q.url!); r.end('<h1>SECRET</h1><script>console.error("LEAK")</script>'); });
  good = await serve((q, r) => {
    if (q.url === '/frames') { r.setHeader('content-type', 'text/html'); return r.end(`<h1>FRAMES</h1><iframe src="${bad}/frame"></iframe><iframe src="/2"></iframe>`); }
    if (q.url === '/frame-go') { r.setHeader('content-type', 'text/html'); return r.end('<h1>FRAMES</h1><iframe src="/go"></iframe>'); }
    if (q.url === '/oopif') { r.setHeader('content-type', 'text/html'); return r.end(`<h1>OUT</h1><iframe src="${good.replace('127.0.0.1', 'localhost')}/later"></iframe>`); }
    if (q.url === '/fast') { r.setHeader('content-type', 'text/html'); return r.end(`<h1>OUT</h1>${`<iframe src="${good.replace('127.0.0.1', 'localhost')}/now"></iframe>`.repeat(5)}`); }
    if (q.url === '/now') { r.setHeader('content-type', 'text/html'); return r.end('<script>location.href = "/go"</script>'); }
    if (q.url === '/later') { r.setHeader('content-type', 'text/html'); return r.end('<p>later</p><script>setTimeout(() => { location.href = "/go"; }, 600)</script>'); }
    if (q.url === '/go') { r.writeHead(302, { location: `${bad}/redirected` }); return r.end(); }
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.end(q.url === '/2' ? '<h1>둘째</h1>' : `<title>첫 화면</title><h1>첫째</h1><a href="/2" target="_blank">다음</a><a href="${bad}/link">바깥</a><input aria-label="이름"><input type="password" aria-label="암호"><script>console.error('터짐')</script>`);
  });
});
afterAll(async () => { await browser.closeAll(); for (const s of servers) s.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const refOf = (text: string, name: string) => text.match(new RegExp(`"${name}"[^\\n]*\\[ref=(\\w+)\\]`))![1];
const session = (asked: string[] = []) => browser.session(async (o) => { asked.push(o); return o === good; });

it('승인한 사이트를 열고, 누르고, 입력한다', async () => {
  const asked: string[] = [];
  const s = session(asked);
  const text = await s.open(good);
  expect(text).toContain('첫 화면');
  expect(text).toContain('터짐');
  expect(await s.type(refOf(text, '이름'), '가나', false)).toContain('가나');
  await expect(s.type(refOf(await s.read(), '암호'), 'x', false)).rejects.toThrow('비밀번호');
  expect((await s.screenshot()).data.subarray(1, 4).toString()).toBe('PNG');
  expect(await s.click(refOf(await s.read(), '다음'))).toContain('둘째');
  expect(asked).toEqual([good]);
  await s.close();
});
it('거부한 사이트는 직접 주소, 링크, 리다이렉트 어느 쪽으로도 내용을 주지 않는다', async () => {
  const s = session();
  await expect(s.open(bad)).rejects.toThrow('거부');
  const text = await s.open(good);
  const after = await s.click(refOf(text, '바깥')).catch((e) => String(e));
  expect(after).not.toContain('SECRET');
  expect(hits).toEqual([]);
  const went = await s.open(`${good}/go`).catch((e) => String(e));
  expect(went).not.toContain('SECRET');
  // 거부한 서버에는 요청 자체가 가지 않는다
  expect(hits).toEqual([]);
  expect(await s.open(`${good}/2`)).not.toContain('LEAK');
  for (const u of ['file:///C:/Windows/win.ini', 'chrome://settings', 'javascript:alert(1)']) await expect(s.open(u)).rejects.toThrow('http');
  await s.close();
});
it('페이지 안에 끼워 넣은 다른 사이트의 내용은 주지 않는다', async () => {
  hits.length = 0;
  const s = session();
  const text = await s.open(`${good}/frames`);
  expect(text).toContain('FRAMES');
  expect(text).toContain('둘째');
  expect(text).not.toContain('SECRET');
  expect(hits).toEqual([]);
  expect(await s.open(`${good}/frame-go`).catch((e) => String(e))).not.toMatch(/SECRET|LEAK/);
  expect(hits).toEqual([]);
  await s.close();
});
it('다른 프로세스에서 도는 iframe이 나중에 옮겨 가도 막는다', async () => {
  hits.length = 0;
  // localhost와 127.0.0.1은 서로 다른 사이트라 크롬이 프로세스를 나눈다
  const other = good.replace('127.0.0.1', 'localhost');
  const s = browser.session(async (o) => o === good || o === other);
  await s.open(`${other}/2`);
  await s.open(`${good}/oopif`);
  await new Promise((r) => setTimeout(r, 1500));
  expect(await s.read().catch((e) => String(e))).not.toMatch(/SECRET|LEAK/);
  expect(hits).toEqual([]);
  await s.close();
});
it('iframe이 뜨자마자 옮겨 가도 요청이 나가지 않는다', async () => {
  hits.length = 0;
  const other = good.replace('127.0.0.1', 'localhost');
  const s = browser.session(async (o) => o === good || o === other);
  await s.open(`${other}/2`);
  for (let i = 0; i < 3; i++) expect(await s.open(`${good}/fast`).catch((e) => String(e))).not.toMatch(/SECRET|LEAK/);
  expect(hits).toEqual([]);
  await s.close();
});
it('크롬 샌드박스를 켜고, 띄울 때마다 새 프로필로 시작한다', async () => {
  const old = join(dir, 'p', 'old-cookie');
  const a = session();
  await a.open(good);
  const lines = execFileSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object CommandLine"], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(join(dir, 'p')));
  await a.close();
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.filter((l) => l.includes('--no-sandbox'))).toEqual([]);
  writeFileSync(old, 'x');
  const b = session();
  await b.open(good);
  expect(existsSync(old)).toBe(false);
  await b.close();
});
it('동시에 불러도 보호 장치가 달린 탭 하나만 쓴다', async () => {
  hits.length = 0;
  const s = session();
  await Promise.allSettled([s.open(`${good}/go`), s.open(`${good}/go`), s.read()]);
  expect(hits).toEqual([]);
  await s.close();
});
it('AI마다 탭이 따로이고, 다 쓰면 크롬을 닫았다가 다시 연다', async () => {
  const [a, b] = [session(), session()];
  await Promise.all([a.open(good), b.open(`${good}/2`)]);
  expect(await a.read()).toContain('첫째');
  expect(await b.read()).toContain('둘째');
  await a.close(); await b.close();
  const c = session();
  expect(await c.open(good)).toContain('첫째');
  await c.close();
});

// 터미널과 크롬 도구를 실제 앱과 AI로 확인한다. 사용: node scripts/e2e-chrome.mjs <빈 폴더>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';
const root = resolve(process.argv[2]), store = join(root, 'user', 'data'), proj = join(root, '한글 폴더');
mkdirSync(join(store, 'rooms'), { recursive: true }); mkdirSync(proj);
const site = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<title>가게</title><body style="font:40px sans-serif;background:#ffe9b0"><h1>오늘의 과일</h1><button onclick="document.querySelector(\'p\').textContent=\'망고 3900원\'">과일 보기</button><p></p>'); });
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${site.address().port}`;
const pid = '11111111-1111-4111-8111-111111111111', rid = '22222222-2222-4222-8222-222222222222';
writeFileSync(join(store, 'settings.json'), JSON.stringify({ projects: [{ id: pid, name: '시험', path: proj }], agents: { claude: { model: 'sonnet', effort: 'low' }, codex: { effort: 'low' }, gemini: { model: 'gemini-helium', effort: 'low' } } }));
writeFileSync(join(store, 'rooms', rid + '.json'), JSON.stringify({ id: rid, title: '크롬 시험', projectId: pid, createdAt: Date.now(), updatedAt: Date.now(), messages: [], tasks: [] }));
const env = { ...process.env, AI_MEETING_DATA: join(root, 'user'), AI_MEETING_DISPLAY: 'MSI' };
delete env.CODEX_HOME; delete env.ELECTRON_RUN_AS_NODE;
const t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const app = await _electron.launch({ ...(process.env.APP_EXE ? { executablePath: process.env.APP_EXE, args: [] } : { args: ['.'] }), env });
const page = await app.firstWindow();
page.on('pageerror', (e) => log('pageerror:', e.message));
page.on('console', (m) => m.type() === 'error' && log('console:', m.text()));
const shot = (n) => page.screenshot({ path: join(root, n) });
const screen = () => page.locator('.screen:not([hidden]) .xterm-rows').innerText();
const until = async (what, fn, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return log('확인:', what); await page.waitForTimeout(150); } throw new Error(what + ' 시간 초과'); };
try {
  await page.locator('nav .fold').first().click(); // 최근 대화가 열린다
  await page.getByRole('button', { name: '터미널', exact: true }).click();
  await until('PowerShell 시작', async () => /한글 폴더>/.test(await screen()));
  await page.keyboard.type('echo ("p"+(40+2))'); await page.keyboard.press('Enter');
  await until('PowerShell 명령', async () => /p42/.test(await screen()));
  await page.getByRole('button', { name: '+ Bash' }).click();
  await until('Bash 시작', async () => /\$/.test(await screen()));
  await page.keyboard.type('echo b$((40+3))'); await page.keyboard.press('Enter');
  await until('Bash 명령', async () => /b43/.test(await screen()));
  await shot('1-terminal.png');
  await page.getByRole('button', { name: '접기', exact: true }).click();
  await page.getByRole('button', { name: /^크롬 (켜짐|꺼짐)/ }).click();
  await page.getByRole('button', { name: '대화', exact: true }).click();
  await page.locator('textarea').first().fill(`${url} 을 browser_open으로 열고 "과일 보기"를 누른 뒤, 화면을 캡처하고 나온 과일과 가격을 한 줄로 말해 줘.`);
  await page.getByRole('button', { name: '보내기' }).click();
  let done = false, first = true;
  while (!done && Date.now() - t0 < 170_000) {
    const card = page.locator('.request').first();
    if (await card.count()) {
      if (first) { await page.waitForTimeout(300); await shot('2-site.png'); first = false; }
      log('카드:', (await card.innerText()).replace(/\s+/g, ' ').slice(0, 90));
      await card.getByRole('button', { name: '허용', exact: true }).click();
    }
    await page.waitForTimeout(300);
    done = !(await page.getByRole('button', { name: '멈추기' }).count()) && !first;
  }
  await page.waitForTimeout(500); await shot('3-chrome.png');
  const room = JSON.parse(readFileSync(join(store, 'rooms', rid + '.json'), 'utf8'));
  for (const m of room.messages) log(m.from, m.error ? '[오류]' : '', m.attachments?.length ? '[캡처]' : '', m.text.replace(/\n/g, ' ').slice(0, 140));
  if (!done) throw new Error('시간 안에 끝나지 않음');
} catch (e) { log('실패:', e.message.split('\n')[0]); await shot('fail.png'); process.exitCode = 1; } finally { await app.close(); site.close(); }

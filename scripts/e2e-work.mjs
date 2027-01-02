// 시험용 저장소에서 세 AI가 작업하고 합치는 과정을 실제 화면으로 확인한다. 사용: node scripts/e2e-work.mjs <빈 폴더>
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';
const root = resolve(process.argv[2]);
const repo = join(root, 'repo'), store = join(root, 'user', 'data');
mkdirSync(repo, { recursive: true }); mkdirSync(join(store, 'rooms'), { recursive: true });
const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
g('init', '-b', 'main'); g('config', 'user.name', 'test'); g('config', 'user.email', 'test@example.com');
writeFileSync(join(repo, 'math.js'), 'export const add = (a, b) => a - b;\n');
g('add', 'math.js'); g('commit', '-m', 'init');
const pid = '11111111-1111-4111-8111-111111111111', rid = '22222222-2222-4222-8222-222222222222';
const low = (model = '') => ({ enabled: true, model, effort: 'low' });
writeFileSync(join(store, 'settings.json'), JSON.stringify({ projects: [{ id: pid, name: 'repo', path: repo }], agents: { claude: low('sonnet'), codex: low(), gemini: low('gemini-helium') } }));
const task = (id, assignee, title, detail, dependsOn = []) => ({ id, assignee, title, detail, dependsOn, status: 'todo' });
writeFileSync(join(store, 'rooms', rid + '.json'), JSON.stringify({
  id: rid, title: '실행 시험', projectId: pid, createdAt: Date.now(), updatedAt: Date.now(), messages: [], tasks: [
    task('1', 'claude', 'add 버그 고치기', 'math.js의 add가 빼기를 해요. 더하기로 고치고, run_command로 `node -e "import(\'./math.js\').then(m=>console.log(m.add(2,3)))"` 를 정확히 한 번 실행해 확인하세요.'),
    task('2', 'codex', 'mul 추가', 'math.js에 곱셈 함수 mul을 export로 추가하세요. add는 건드리지 마세요. 명령 실행 확인은 필요 없어요.', ['1']),
    task('3', 'gemini', '색 파일 만들기', 'ask_user로 "무슨 색으로 할까요?"라고 물어본 뒤, 답한 색 이름만 담은 color.txt를 만드세요. 명령은 쓰지 마세요.'),
  ],
}));
const env = { ...process.env, AI_MEETING_DATA: join(root, 'user'), AI_MEETING_DISPLAY: 'MSI' };
delete env.CODEX_HOME; delete env.ELECTRON_RUN_AS_NODE;
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const app = await _electron.launch({ ...(process.env.APP_EXE ? { executablePath: process.env.APP_EXE, args: [] } : { args: ['.'] }), env });
const page = await app.firstWindow();
page.on('pageerror', (e) => log('pageerror:', e.message));
page.on('console', (m) => m.type() === 'error' && log('console:', m.text()));
const shot = (n) => page.screenshot({ path: join(root, n) });
const tags = async () => (await page.locator('.tag').allInnerTexts()).join(',');
try {
  await page.locator('.limit').nth(2).waitFor({ timeout: 40_000 });
  await page.getByRole('button', { name: /^설정/ }).click();
  await page.getByRole('button', { name: 'AI 연결', exact: true }).click();
  await page.locator('dialog select').first().waitFor();
  await shot('1-settings.png');
  await page.locator('dialog section').nth(2).getByRole('button', { name: '연결 해제' }).click();
  await page.waitForTimeout(400);
  log('연결 해제 뒤 목록:', await page.locator('.limit strong').allInnerTexts());
  await page.locator('dialog section').nth(2).getByRole('button', { name: '연결', exact: true }).click();
  await page.getByRole('button', { name: '닫기' }).click();
  await page.locator('nav .fold').first().click(); // 최근 대화가 열린다
  await page.getByRole('tab', { name: '분담표' }).click();
  await page.getByRole('button', { name: /승인하고/ }).click();
  let seen = 0;
  while (Date.now() - t0 < 270_000) {
    const card = page.locator('.request').first();
    if (await card.count()) {
      const text = (await card.innerText()).replace(/\n/g, ' ');
      log('카드:', text.slice(0, 200));
      if (!seen++) await shot('2-request.png');
      if (await card.getAttribute('aria-label') === '질문') { await card.locator('input').fill('초록'); await card.getByRole('button', { name: '답하기' }).click(); }
      else await card.getByRole('button', { name: '허용', exact: true }).click();
      await page.waitForTimeout(300);
    }
    const now = await tags();
    if (/^(합치기 대기|멈춤),(합치기 대기|멈춤|순서 기다림),(합치기 대기|멈춤)$/.test(now) && !(now.includes('순서') && now.startsWith('합치기'))) break;
    await page.waitForTimeout(400);
  }
  log('상태:', await tags());
  await shot('3-ready.png');
  log('합치기 전 원본:', readFileSync(join(repo, 'math.js'), 'utf8').trim(), '| 변경', g('status', '--porcelain') || '없음');
  await page.getByRole('button', { name: '변경 보기' }).first().click();
  await page.locator('.diff pre').waitFor(); await shot('4-diff.png');
  await page.getByRole('button', { name: '닫기' }).click();
  for (let i = 0; i < 3; i++) { const b = page.getByRole('button', { name: '합치기', exact: true }).first(); if (await b.count()) { await b.click(); await page.waitForTimeout(1500); } }
  log('합친 뒤:', await tags(), '|', readFileSync(join(repo, 'math.js'), 'utf8').trim().replace(/\s*\n/g, ' '), '|', readdirSync(repo).join(' '));
  log('작업 폴더 수:', g('worktree', 'list').split('\n').length, '남은 브랜치:', g('branch', '--list', 'ai-meeting/*') || '없음');
  await page.getByRole('tab', { name: 'Git' }).click(); await page.waitForTimeout(700); await shot('5-git.png');
  log('오류:', await page.locator('.notice.bad, .error').allInnerTexts());
} catch (e) { log('실패:', e.message.split('\n')[0], await tags()); await shot('fail.png'); process.exitCode = 1; } finally { await app.close(); }

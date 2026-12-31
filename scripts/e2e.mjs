// 실제 앱을 MSI 모니터에 띄워 AI들과 회의를 한 번 돌린다. 사용: node scripts/e2e.mjs <시험용 데이터 폴더> <첨부 이미지>
import { _electron } from 'playwright-core';
import { join } from 'node:path';
const [, , data, image] = process.argv;
const env = { ...process.env, AI_MEETING_DATA: data, AI_MEETING_DISPLAY: 'MSI' };
delete env.CODEX_HOME; // 오르카 밖에서 켠 상태와 같게
delete env.ELECTRON_RUN_AS_NODE;
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const app = await _electron.launch({ ...(process.env.APP_EXE ? { executablePath: process.env.APP_EXE, args: [] } : { args: ['.'] }), env });
const page = await app.firstWindow();
page.on('console', (m) => m.type() === 'error' && log('console:', m.text()));
page.on('pageerror', (e) => log('pageerror:', e.message));
const shot = (n) => page.screenshot({ path: join(data, n) });
try {
  await page.locator('.limits .avatar').nth(2).waitFor({ timeout: 40_000 });
  await page.locator('input[type=file][multiple]').setInputFiles(image);
  await page.locator('textarea').fill('첨부 이미지에 적힌 단어를 앱 이름으로 써도 될지 짧게 회의해 줘. 각자 두 문장 이내로.');
  await shot('1-compose.png');
  await page.getByRole('button', { name: '회의', exact: true }).click();
  await page.getByRole('button', { name: '회의 시작' }).click();
  await page.locator('.typing').first().waitFor();
  await page.locator('.divider').first().waitFor({ timeout: 90_000 });
  log('첫 의견'); await shot('2-opinion.png');
  await page.getByRole('button', { name: '멈추기' }).waitFor({ state: 'detached', timeout: 240_000 });
  log('회의 끝');
  await page.waitForTimeout(500);
  await shot('3-end.png');
  await page.locator('.thumb').first().click();
  await page.waitForTimeout(300);
  log('이미지 확대:', await page.locator('.zoom img').evaluate((i) => i.naturalWidth));
  await page.keyboard.press('Escape');
  log('한도:', (await page.locator('.limit').allInnerTexts()).map((t) => t.replace(/\n/g, ' ')));
  log('실패한 답:', await page.locator('.bubble.bad').allInnerTexts());
  log('순서:', await page.locator('.divider').allInnerTexts(), '말풍선', await page.locator('.bubble:not(.typing)').count());
} catch (e) { log('실패:', e.message.split('\n')[0]); await shot('fail.png'); process.exitCode = 1; } finally { await app.close(); }

// 첫 화면에서 바로 대화를 시작하고 지우는 과정을 확인한다. 코덱스만 한 번 부른다. 사용: node scripts/e2e-home.mjs <빈 폴더>
import { join } from 'node:path';
import { _electron } from 'playwright-core';
const root = process.argv[2];
const env = { ...process.env, AI_MEETING_DATA: join(root, 'user'), AI_MEETING_DISPLAY: 'MSI' };
delete env.CODEX_HOME; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ ...(process.env.APP_EXE ? { executablePath: process.env.APP_EXE, args: [] } : { args: ['.'] }), env });
const page = await app.firstWindow();
page.on('pageerror', (e) => console.log('pageerror:', e.message));
try {
  await page.locator('.limits .avatar').nth(2).waitFor({ timeout: 40_000 });
  await page.getByRole('button', { name: '대화', exact: true }).click();
  await page.locator('textarea').first().fill('@코덱스 숫자 7만 답해 줘');
  await page.keyboard.press('Enter');
  await page.locator('.msg:not(.mine) .bubble:not(.typing)').first().waitFor({ timeout: 60_000 });
  console.log('답:', await page.locator('.msg:not(.mine) .bubble').allInnerTexts(), '방:', await page.locator('.room-open').allInnerTexts());
  await page.getByRole('button', { name: '새 대화', exact: true }).click();
  await page.locator('.home').waitFor();
  await page.locator('.room').hover();
  await page.getByRole('button', { name: '대화 삭제' }).click();
  await page.getByRole('button', { name: '한 번 더 누르면 삭제' }).click();
  await page.waitForTimeout(400);
  console.log('삭제 뒤 방 수:', await page.locator('.room').count());
} catch (e) { console.log('실패:', e.message.split('\n')[0]); await page.screenshot({ path: join(root, 'fail.png') }); process.exitCode = 1; } finally { await app.close(); }

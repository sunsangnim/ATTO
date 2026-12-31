// 저장된 데이터로 주요 화면을 찍는다. AI를 부르지 않는다. 사용: node scripts/shots.mjs <사용자 데이터 폴더> <저장할 폴더>
import { join } from 'node:path';
import { _electron } from 'playwright-core';
const [, , data, out] = process.argv;
const env = { ...process.env, AI_MEETING_DATA: data, AI_MEETING_DISPLAY: 'MSI' };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ ...(process.env.APP_EXE ? { executablePath: process.env.APP_EXE, args: [] } : { args: ['.'] }), env });
const page = await app.firstWindow();
page.on('pageerror', (e) => console.log('pageerror:', e.message));
const shot = (n) => page.screenshot({ path: join(out, n) });
try {
  await page.locator('.limits .avatar').nth(2).waitFor({ timeout: 40_000 });
  await page.locator('.meter').nth(4).waitFor({ timeout: 40_000 }).catch(() => {});
  await shot('home.png');
  // 글자도 이름도 없는 버튼이 있으면 알려준다
  const nameless = () => page.locator('button').evaluateAll((b) => b.filter((x) => x.offsetParent && !(x.getAttribute('aria-label') || x.innerText.trim())).map((x) => x.outerHTML.slice(0, 100)));
  console.log('이름 없는 버튼:', await nameless());
  await page.locator('.recent button').first().click();
  await page.waitForTimeout(500); await shot('room.png'); console.log(await nameless());
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.waitForTimeout(300); await shot('settings-dark.png'); console.log(await nameless());
} catch (e) { console.log('실패:', e.message.split('\n')[0]); await shot('fail.png'); process.exitCode = 1; } finally { await app.close(); }

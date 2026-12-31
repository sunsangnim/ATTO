// 저장된 대화를 다시 열어 화면만 확인한다. AI를 부르지 않는다. 사용: node scripts/reopen.mjs <데이터 폴더>
import { _electron } from 'playwright-core';
import { join } from 'node:path';
const data = process.argv[2];
const env = { ...process.env, AI_MEETING_DATA: data, AI_MEETING_DISPLAY: 'MSI' };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ ...(process.env.APP_EXE ? { executablePath: process.env.APP_EXE, args: [] } : { args: ['.'] }), env });
const page = await app.firstWindow();
try {
  await page.locator('.room-open').first().click({ timeout: 10_000 });
  await page.waitForTimeout(700);
  const gap = await page.locator('.talk').evaluate((b) => b.scrollHeight - b.scrollTop - b.clientHeight);
  const raw = (await page.locator('.bubble').allInnerTexts()).filter((t) => t.includes('**')).length;
  await page.locator('.talk').evaluate((b) => { b.scrollTop = 100; });
  await page.waitForTimeout(200);
  await page.locator('.talk').evaluate((b) => { b.style.paddingRight = '200px'; });
  await page.waitForTimeout(200);
  const kept = await page.locator('.talk').evaluate((b) => b.scrollTop < 200);
  console.log({ 바닥까지_거리: gap, 별표_남은_말풍선: raw, 위로_올리면_유지: kept });
  if (gap > 2 || raw || !kept) process.exitCode = 1;
  await page.screenshot({ path: join(data, '4-reopen.png') });
} finally { await app.close(); }

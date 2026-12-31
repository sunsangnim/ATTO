// build/icon.svg로 설치 파일용 icon.png를 만든다
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 512, height: 512 } });
await p.setContent(`<style>body{margin:0}</style>${readFileSync('build/icon.svg', 'utf8')}`);
await p.screenshot({ path: 'build/icon.png', omitBackground: true });
await b.close();

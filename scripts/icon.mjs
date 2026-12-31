// build/icon.svg로 앱 아이콘(icon.ico)을 만든다. 작은 크기에서는 로고가 뭉개져서 점으로 그린 icon-small.svg를 쓴다
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage();
const draw = async (size) => {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${readFileSync(size < 48 ? 'build/icon-small.svg' : 'build/icon.svg', 'utf8')}`);
  return p.screenshot({ omitBackground: true });
};
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const images = [];
for (const s of sizes) images.push(await draw(s));
writeFileSync('build/icon.png', await draw(512));
await b.close();
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let at = head.length;
sizes.forEach((s, i) => {
  const o = 6 + 16 * i;
  head[o] = head[o + 1] = s % 256; // 256은 0으로 적는다
  head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(images[i].length, o + 8); head.writeUInt32LE(at, o + 12);
  at += images[i].length;
});
writeFileSync('build/icon.ico', Buffer.concat([head, ...images]));

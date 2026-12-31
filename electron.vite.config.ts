import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { cpSync, readdirSync, rmSync } from 'node:fs';
import react from '@vitejs/plugin-react';

const csp = {
  name: 'csp',
  apply: 'build' as const, // 개발 모드의 새로고침 스크립트는 인라인이라 빌드에만 적용한다
  transformIndexHtml: (_html: string, page: { filename: string }) => [{ tag: 'meta', injectTo: 'head-prepend' as const, attrs: { 'http-equiv': 'Content-Security-Policy', content: page.filename.endsWith('voice.html') ? "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'" : "default-src 'self'; img-src 'self' media: blob: data:; style-src 'self' 'unsafe-inline'" } }],
};

/** 받아쓰기 엔진을 인터넷에서 받지 않게 앱에 넣는다 */
const ort = {
  name: 'ort',
  apply: 'build' as const,
  closeBundle: () => { for (const x of ['mjs', 'wasm']) cpSync(`node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.${x}`, `out/renderer/ort/ort-wasm-simd-threaded.asyncify.${x}`); for (const f of readdirSync('out/renderer/assets')) if (f.startsWith('ort-wasm')) rmSync(`out/renderer/assets/${f}`); },
};

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: 'src/main/index.ts' } } },
  },
  preload: {
    // sandbox된 preload는 CommonJS여야 한다
    build: { rollupOptions: { input: { index: 'src/preload/index.ts', voice: 'src/preload/voice.ts' }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react(), csp, ort],
    build: { rollupOptions: { input: { index: 'src/renderer/index.html', voice: 'src/renderer/voice.html' } } },
  },
});

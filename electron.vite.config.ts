import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

const csp = {
  name: 'csp',
  apply: 'build' as const, // 개발 모드의 새로고침 스크립트는 인라인이라 빌드에만 적용한다
  transformIndexHtml: () => [{ tag: 'meta', injectTo: 'head-prepend' as const, attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'self'; img-src 'self' media: blob: data:; style-src 'self' 'unsafe-inline'" } }],
};

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: 'src/main/index.ts' } } },
  },
  preload: {
    // sandbox된 preload는 CommonJS여야 한다
    build: { rollupOptions: { input: { index: 'src/preload/index.ts' }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react(), csp],
    build: { rollupOptions: { input: { index: 'src/renderer/index.html' } } },
  },
});

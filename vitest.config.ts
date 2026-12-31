import { defineConfig } from 'vitest/config';

// git을 여러 번 실행하는 테스트가 있어서 PC가 바쁘면 기본 5초를 넘긴다
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000 } });

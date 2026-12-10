import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
    testTimeout: process.env.E2E_DEBUG
      ? 1800 * 1000
      : process.env.CI
        ? 30000
        : 15000,
    setupFiles: ['./test/setup.ts'],
  },
  plugins: [
    swc.vite({
      jsc: {
        transform: {
          useDefineForClassFields: false,
        },
      },
    }),
  ],
});

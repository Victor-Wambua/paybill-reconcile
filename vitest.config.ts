import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/domain/**/*.ts', 'src/engine/service.ts', 'src/engine/schema.ts'],
      reporter: ['text', 'json-summary'],
    },
  },
});

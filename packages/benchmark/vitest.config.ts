import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The tests build with the real kernel, whose module takes a second or two to load.
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 180_000, hookTimeout: 180_000 },
});

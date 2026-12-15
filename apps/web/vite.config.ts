import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { PRODUCT_NAME, WORKSPACE_STORAGE_KEY } from '@cad/config';

/** Default dev port. Override with CAD_DEV_PORT (e.g. 5180 for a worktree). 5173 is reserved for the main checkout. */
const port = Number(process.env.CAD_DEV_PORT ?? 5173);

/** Injects central config values into index.html: the product name and the persisted-workspace key. */
function injectConfig(): Plugin {
  return {
    name: 'inject-central-config',
    transformIndexHtml(html) {
      return html
        .replaceAll('__PRODUCT_NAME__', PRODUCT_NAME)
        .replaceAll('__WORKSPACE_STORAGE_KEY__', WORKSPACE_STORAGE_KEY);
    },
  };
}

export default defineConfig({
  plugins: [react(), injectConfig()],
  // One dev cache per port, so the e2e server (5199) can run beside a developer's server.
  cacheDir: `node_modules/.vite-${port}`,
  server: {
    host: 'localhost',
    port,
    strictPort: true,
  },
  preview: {
    host: 'localhost',
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
  test: {
    include: ['src/**/*.test.ts', 'dev/**/*.test.ts'],
    environment: 'node',
    // Some tests load the kernel's WASM module and run real operations, which takes seconds.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

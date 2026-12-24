import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { PRODUCT_NAME, WORKSPACE_STORAGE_KEY } from '@cad/config';
import { planAnswers } from './dev/plan-answers';
import { e2eCacheDir, e2eIdentityPlugin } from '../../scripts/e2e-ports.mjs';

/** Default dev port. Override with CAD_DEV_PORT (e.g. 5180 for a worktree). 5173 is reserved for the main checkout. */
const port = Number(process.env.CAD_DEV_PORT ?? 5173);
/** The e2e service this server answers as (scripts/e2e-ports.mjs). The production check's preview sets 'prod'; otherwise 'web'. */
const e2eService = process.env.CAD_E2E_SERVICE ?? 'web';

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

/** Benchmark runs lie outside this app's folder, which is all Vite watches. A run that finishes must show up without a restart. */
function watchBenchmarks(): Plugin {
  return {
    name: 'watch-benchmark-runs',
    configureServer(server) {
      server.watcher.add(fileURLToPath(new URL('../../benchmarks', import.meta.url)));
    },
  };
}

const page = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react(), injectConfig(), watchBenchmarks(), planAnswers(), e2eIdentityPlugin(e2eService)],
  // One dev cache per port, so a developer's server can run beside another. An e2e run gets its own cache directory.
  cacheDir: e2eCacheDir(e2eService, `node_modules/.vite-${port}`),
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
    // The app, and the Benchmarks page at /benchmarks/.
    rolldownOptions: { input: [page('index.html'), page('benchmarks/index.html')] },
  },
  test: {
    include: ['src/**/*.test.ts', 'dev/**/*.test.ts'],
    environment: 'node',
    // Some tests load the kernel's WASM module and run real operations, which takes seconds.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

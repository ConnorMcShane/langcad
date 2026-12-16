import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { e2eCacheDir, e2eIdentityPlugin } from '../../../scripts/e2e-ports.mjs';

/**
 * Test-only page that runs the persistence package in Chromium. The port is chosen per run by
 * playwright.config.ts (scripts/e2e-ports.mjs) and passed on the command line, so it is never fixed.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [e2eIdentityPlugin('persistence')],
  cacheDir: e2eCacheDir('persistence', fileURLToPath(new URL('../node_modules/.vite-persistence', import.meta.url))),
  server: { host: 'localhost', fs: { allow: ['../../..'] } },
  build: { target: 'es2022' },
});

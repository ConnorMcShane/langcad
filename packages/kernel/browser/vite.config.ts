import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { e2eRun, e2eCacheDir, e2eIdentityPlugin } from '../../../scripts/e2e-ports.mjs';

const { ports } = await e2eRun([{ name: 'kernel' }]);

/** Test-only page that runs the kernel worker in Chromium. */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: e2eCacheDir('kernel', fileURLToPath(new URL('../node_modules/.vite-kernel', import.meta.url))),
  server: { host: 'localhost', port: ports.kernel!, strictPort: true, fs: { allow: ['../../..'] } },
  build: { target: 'es2022' },
  plugins: [e2eIdentityPlugin('kernel')],
});

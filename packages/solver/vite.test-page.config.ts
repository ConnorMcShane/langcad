// Test-only Vite page that runs the real solver worker in a browser. Used by the Playwright test in e2e/.
// The port is a free per-run port from scripts/e2e-ports.mjs (a random free port when run by hand).
// The app's dev server (5173) and the web e2e server are never touched.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { e2eRun, e2eCacheDir, e2eIdentityPlugin } from '../../scripts/e2e-ports.mjs';

const { ports } = await e2eRun([{ name: 'solver' }]);
const port = ports.solver!;

export default defineConfig({
  root: fileURLToPath(new URL('./test-page', import.meta.url)),
  cacheDir: e2eCacheDir('solver', fileURLToPath(new URL('../../node_modules/.vite-solver', import.meta.url))),
  server: {
    host: 'localhost',
    port,
    strictPort: true,
  },
  preview: {
    host: 'localhost',
    port,
    strictPort: true,
  },
  worker: {
    format: 'es',
  },
  plugins: [e2eIdentityPlugin('solver')],
});

// Test-only Vite page that runs the real solver worker in a browser. Used by the Playwright test in e2e/.
// Port 5220 is reserved for this page. The app's dev server (5173) and the web e2e server (5199) are never touched.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./test-page', import.meta.url)),
  server: {
    host: 'localhost',
    port: 5220,
    strictPort: true,
  },
  preview: {
    host: 'localhost',
    port: 5220,
    strictPort: true,
  },
  worker: {
    format: 'es',
  },
});

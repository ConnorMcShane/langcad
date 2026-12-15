import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** Test-only page that runs the kernel worker in Chromium. */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../node_modules/.vite-kernel', import.meta.url)),
  server: { host: 'localhost', port: 5210, strictPort: true, fs: { allow: ['../../..'] } },
  build: { target: 'es2022' },
});

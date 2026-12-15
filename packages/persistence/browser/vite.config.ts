import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** Test-only page that runs the persistence package in Chromium. Port 5220 is set in playwright.config.ts. */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../node_modules/.vite-persistence', import.meta.url)),
  server: { host: 'localhost', port: 5220, strictPort: true, fs: { allow: ['../../..'] } },
  build: { target: 'es2022' },
});

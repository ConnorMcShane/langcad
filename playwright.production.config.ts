import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end checks against the production build: `vite build`, then `vite preview` on port 5210. They confirm that the
 * sketch solver worker and its WASM load from the built files, not only in the dev server. Port 5210 is shared with other
 * test runs, so the server is started with strictPort and never reused.
 */
const PROD_PORT = 5210;

export default defineConfig({
  testDir: 'apps/web/e2e-prod',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results-prod',
  use: {
    baseURL: `http://localhost:${PROD_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'production',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: `npm run build --workspace @cad/web && npm run preview --workspace @cad/web -- --port ${PROD_PORT} --strictPort`,
    url: `http://localhost:${PROD_PORT}`,
    reuseExistingServer: false,
    timeout: 300_000,
  },
});

import { defineConfig, devices } from '@playwright/test';
import { e2eReadyUrl, e2eRun } from './scripts/e2e-ports.mjs';

/**
 * End-to-end checks against the production build: `vite build`, then `vite preview` on a free per-run port (see
 * scripts/e2e-ports.mjs). They confirm that the sketch solver worker and its WASM load from the built files, not only in
 * the dev server. The preview answers as the 'prod' service (CAD_E2E_SERVICE), so a foreign server never passes as ready.
 */
const { ports } = await e2eRun([{ name: 'prod' }]);
const PROD_PORT = ports.prod!;

export default defineConfig({
  testDir: 'apps/web/e2e-prod',
  fullyParallel: false,
  globalSetup: './scripts/e2e-global-setup.mjs',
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
    {
      // The assistant's builds: a worker that starts the kernel and the solver in workers of its own.
      name: 'production-builds',
      testDir: 'apps/web/e2e',
      testMatch: 'connector.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: `npm run build --workspace @cad/web && npm run preview --workspace @cad/web -- --port ${PROD_PORT} --strictPort`,
    env: { CAD_E2E_SERVICE: 'prod' },
    url: e2eReadyUrl('prod'),
    reuseExistingServer: false,
    timeout: 300_000,
  },
});

import { defineConfig, devices } from '@playwright/test';
import { e2eReadyUrl, e2eRun } from './scripts/e2e-ports.mjs';

// Free ports for this run (see scripts/e2e-ports.mjs). CAD_DEV_PORT still overrides the web port.
const { ports } = await e2eRun([
  { name: 'web', override: 'CAD_DEV_PORT' },
  { name: 'solver' },
]);
const WEB_PORT = ports.web!;
const SOLVER_PORT = ports.solver!;

/**
 * End-to-end tests run against their own Vite dev servers on free per-run ports, so they never touch the
 * developer's dev server (5173) or any other checkout's e2e server.
 */
export default defineConfig({
  testDir: 'apps/web/e2e',
  fullyParallel: true,
  globalSetup: './scripts/e2e-global-setup.mjs',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      // Solver worker test page (packages/solver).
      name: 'solver-worker',
      testDir: 'packages/solver/e2e',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${SOLVER_PORT}` },
    },
  ],
  webServer: [
    {
      command: 'npm run dev --workspace @cad/web',
      url: e2eReadyUrl('web'),
      env: { CAD_DEV_PORT: String(WEB_PORT) },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'npm run test-page --workspace @cad/solver',
      url: e2eReadyUrl('solver'),
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});

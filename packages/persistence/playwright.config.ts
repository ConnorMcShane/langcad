import { defineConfig, devices } from '@playwright/test';
import { e2eReadyUrl, e2eRun } from '../../scripts/e2e-ports.mjs';

/**
 * Browser test for persistence in real Chromium. Its own Vite harness runs on a free per-run port
 * (see scripts/e2e-ports.mjs), never on a fixed one, so it cannot collide with the live app or another run.
 */
const { ports } = await e2eRun([{ name: 'persistence' }]);
const PERSISTENCE_PORT = ports.persistence!;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../test-results/persistence',
  globalSetup: '../../scripts/e2e-global-setup.mjs',
  use: {
    baseURL: `http://localhost:${PERSISTENCE_PORT}`,
    trace: 'retain-on-failure',
    // Playwright turns the back-forward cache off by default. A user's Chromium has it on, so it is left on here.
    launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite --config browser/vite.config.ts --port ${PERSISTENCE_PORT} --strictPort`,
    url: e2eReadyUrl('persistence'),
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

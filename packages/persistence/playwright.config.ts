import { defineConfig, devices } from '@playwright/test';

/** Browser test for persistence in real Chromium. Its own Vite harness on port 5220; never 5173 or 5199. */
const PERSISTENCE_PORT = 5220;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../test-results/persistence',
  use: {
    baseURL: `http://localhost:${PERSISTENCE_PORT}`,
    trace: 'retain-on-failure',
    // Playwright turns the back-forward cache off by default. A user's Chromium has it on, so it is left on here.
    launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite --config browser/vite.config.ts --port ${PERSISTENCE_PORT} --strictPort`,
    url: `http://localhost:${PERSISTENCE_PORT}/index.html`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

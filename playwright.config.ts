import { defineConfig, devices } from '@playwright/test';

const E2E_PORT = 5199;

/**
 * End-to-end tests run against their own Vite dev server on port 5199, so they
 * never touch the developer's dev server (5173) or any worktree dev server.
 */
export default defineConfig({
  testDir: 'apps/web/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      // Solver worker test page (packages/solver), port 5220.
      name: 'solver-worker',
      testDir: 'packages/solver/e2e',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5220' },
    },
  ],
  webServer: [
    {
      command: 'npm run dev --workspace @cad/web',
      url: `http://localhost:${E2E_PORT}`,
      env: { CAD_DEV_PORT: String(E2E_PORT) },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'npm run test-page --workspace @cad/solver',
      url: 'http://localhost:5220',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});

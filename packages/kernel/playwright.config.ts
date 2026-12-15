import { defineConfig, devices } from '@playwright/test';

/** Browser test for the kernel worker. Its own Vite page on port 5210; never port 5173. */
const KERNEL_PORT = 5210;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../test-results/kernel',
  use: { baseURL: `http://localhost:${KERNEL_PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite --config browser/vite.config.ts --port ${KERNEL_PORT} --strictPort`,
    url: `http://localhost:${KERNEL_PORT}/index.html`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

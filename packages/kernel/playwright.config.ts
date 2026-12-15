import { defineConfig, devices } from '@playwright/test';
import { e2eReadyUrl, e2eRun } from '../../scripts/e2e-ports.mjs';

/** Browser test for the kernel worker. Its own Vite page on a free per-run port (see scripts/e2e-ports.mjs); never port 5173. */
const { ports } = await e2eRun([{ name: 'kernel' }]);
const KERNEL_PORT = ports.kernel!;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  globalSetup: '../../scripts/e2e-global-setup.mjs',
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../test-results/kernel',
  use: { baseURL: `http://localhost:${KERNEL_PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite --config browser/vite.config.ts --port ${KERNEL_PORT} --strictPort`,
    url: e2eReadyUrl('kernel'),
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

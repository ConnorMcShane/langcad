// Runs the real solver worker in Chromium (served by vite.test-page.config.ts on a free per-run port).
import { expect, test } from '@playwright/test';

interface Report {
  done: boolean;
  error?: string;
  rectangle?: { status: string; dof: number | null; residualMax: number; solved: boolean };
  chain?: { status: string; dof: number | null; residualMax: number; solved: boolean; totalMs: number };
  invalid?: { solved: boolean; status: string };
  drag?: { pinMode: string; frames: number; maxError: number; statuses: string[]; frameMs: number[] };
  timeout?: { reason: string; limitMs: number | null; message: string; afterSolved: boolean };
  killed?: { reason: string; elapsedMs: number; afterSolved: boolean };
}

test('the solver worker solves, refuses invalid input and drags in Chromium', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { __solverReport?: { done?: boolean } }).__solverReport?.done === true,
    undefined,
    { timeout: 90_000 },
  );
  const report = await page.evaluate(() => (window as unknown as { __solverReport: unknown }).__solverReport) as Report;

  expect(report.error, 'worker run failed').toBeUndefined();
  expect(pageErrors).toEqual([]);

  expect(report.rectangle?.solved).toBe(true);
  expect(report.rectangle?.status).toBe('fully');
  expect(report.rectangle?.dof).toBe(0);
  expect(report.rectangle?.residualMax).toBeLessThan(1e-6);

  expect(report.chain?.solved).toBe(true);
  expect(report.chain?.status).toBe('fully');
  expect(report.chain?.dof).toBe(0);
  expect(report.chain?.residualMax).toBeLessThan(1e-6);

  expect(report.invalid?.solved).toBe(false);
  expect(report.invalid?.status).toBe('failed');

  expect(report.drag?.pinMode).toBe('driving');
  expect(report.drag?.frames).toBe(20);
  expect(report.drag?.statuses.every((s) => s === 'ok')).toBe(true);
  expect(report.drag?.maxError).toBeLessThan(1e-6);
  console.log(`SOLVER_WORKER_REPORT ${JSON.stringify({ chain: report.chain, timeout: report.timeout, killed: report.killed })}`);
  expect(report.timeout?.reason).toBe('TIMED_OUT');
  expect(report.timeout?.limitMs).toBe(1);
  expect(report.timeout?.message).toMatch(/sketch is unchanged/);
  expect(report.timeout?.afterSolved).toBe(true);

  // Stopped from outside: the failure arrives within the limit (plus the ack wait), and the next solve is answered.
  expect(['TIMED_OUT', 'NOT_STARTED']).toContain(report.killed?.reason);
  expect(report.killed?.elapsedMs).toBeLessThan(10_000);
  expect(report.killed?.afterSolved).toBe(true);
});

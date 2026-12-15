/**
 * The kernel worker in Chromium (its own Vite page on a free per-run port). The probe page runs 20 rounds of box, cylinder, translate, cut,
 * properties and tessellate through the typed client. This spec checks the analytic results from inside the
 * browser, that no page error occurred, that the session released everything, and that the main thread kept
 * ticking while the worker was busy. It prints per-operation timings for P0-30.
 */
import { test, expect } from '@playwright/test';

interface Probe {
  ready: boolean;
  timings: Record<string, number[]>;
  rounds: number;
  cutVolume?: number;
  faces?: number;
  triangles?: number;
  historyMappings?: number;
  maxGapMs?: number;
  ticks?: number;
  sessionId?: string;
  error?: string;
}

/** Longest gap between main-thread timer ticks allowed while the worker runs. 100 ms is about six 60 Hz frames.
 *  Measured on this machine: 7.5 ms longest gap, while the slowest post-start kernel call (cut) took 41.6 ms.
 *  If the kernel ran on the main thread, the gap would be as long as that call. */
const MAX_MAIN_THREAD_GAP_MS = 100;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? Number.NaN;
};

test('kernel worker in Chromium: analytic results, no leaks, main thread stays responsive', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto('/index.html');
  await page.waitForFunction(() => (window as unknown as { __kernelProbe?: { ready: boolean } }).__kernelProbe?.ready === true, undefined, {
    timeout: 120_000,
  });
  const probe = await page.evaluate(() => (window as unknown as { __kernelProbe: Probe }).__kernelProbe);

  expect(probe.error, 'probe error').toBeUndefined();
  expect(pageErrors).toEqual([]);
  expect(probe.rounds).toBe(20);
  expect(probe.sessionId, 'session id from the worker').toMatch(/.+/);
  // 4000 - 16 pi 10 for the cut, 7 faces (the hole adds one), and a history with mappings.
  expect(probe.cutVolume).toBeCloseTo(4000 - 16 * Math.PI * 10, 6);
  expect(probe.faces).toBe(7);
  expect(probe.triangles).toBeGreaterThan(0);
  expect(probe.historyMappings).toBeGreaterThan(0);
  expect(probe.ticks, 'main-thread ticks observed').toBeGreaterThan(10);
  expect(probe.maxGapMs, 'longest main-thread gap while the worker ran').toBeLessThan(MAX_MAIN_THREAD_GAP_MS);

  const rows = Object.entries(probe.timings).map(([name, xs]) => ({
    operation: name,
    samples: xs.length,
    medianMs: +median(xs).toFixed(2),
    maxMs: +Math.max(...xs).toFixed(2),
  }));
  console.log('P0-30 kernel timings (Chromium, one worker, 20 rounds):');
  console.table(rows);
  console.log(`main-thread longest gap ${probe.maxGapMs?.toFixed(2)} ms over ${probe.ticks} ticks`);
  testInfo.annotations.push({ type: 'timings', description: JSON.stringify(rows) });
});

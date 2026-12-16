// The sketch solver in a real browser: the sample part's width is a dimension of its block sketch. Changing the width
// re-solves the sketch in the solver worker, rebuilds the solid, and undo and redo move the bounds back and forth. The
// solve times reported by the app are recorded in the test output. No console errors on the way.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Point = [number, number, number];

interface ModelState {
  status: 'empty' | 'ok' | 'failed';
  busy: boolean;
  canUndo: boolean;
  canRedo: boolean;
  error: { message: string } | null;
  features: Record<string, { state: string }>;
}

interface SolverStats {
  solves: number;
  failures: number;
  timeouts: number;
  cancelled: number;
  lastMs: number | null;
  maxMs: number | null;
}

interface DebugHook {
  modelling(): ModelState;
  bodies(): Record<string, { bounds: { min: Point; max: Point } | null }>;
  solver(): SolverStats;
}

const debug = (page: Page) => ({
  state: () => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.modelling()),
  maxX: async () => {
    const bodies = await page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.bodies());
    const b = bodies.f1?.bounds;
    if (!b) throw new Error('body f1 is not shown');
    return b.max[0];
  },
  solver: () => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.solver()),
});

/** Opens the app and collects console errors and warnings, except the GPU driver's readback notices. */
async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message .*Performance/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
  return errors;
}

test.describe('sketch solver', () => {
  test('changing the width re-solves the sketch and rebuilds the block; undo and redo move it back and forth', async ({ page }, testInfo) => {
    const errors = await open(page);
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await debug(page).state()).status).toBe('ok');
    await expect.poll(async () => (await debug(page).state()).busy).toBe(false);
    expect(await debug(page).maxX()).toBeCloseTo(40, 3);
    const before = await debug(page).solver();
    expect(before.solves).toBeGreaterThanOrEqual(1);
    expect(before.failures + before.timeouts).toBe(0);

    await page.getByTestId('param-expr-width').fill('50 mm');
    await page.getByTestId('param-expr-width').press('Enter');
    await expect.poll(() => debug(page).maxX()).toBeCloseTo(50, 3);
    // A healthy solve shows no status line in the panel; the solver counters below are the evidence that it ran.
    await expect(page.getByTestId('part-status')).toHaveCount(0);
    const after = await debug(page).solver();
    expect(after.solves).toBeGreaterThan(before.solves);
    expect(after.timeouts).toBe(0);
    expect(after.failures).toBe(0);
    // The solve times the app measured in this browser, printed for the record.
    console.log(`SKETCH_SOLVE_MS last=${after.lastMs?.toFixed(2)} slowest=${after.maxMs?.toFixed(2)} solves=${after.solves} timeouts=${after.timeouts}`);
    testInfo.annotations.push({ type: 'solve-time', description: `last ${after.lastMs?.toFixed(1)} ms, slowest ${after.maxMs?.toFixed(1)} ms` });

    await page.getByTestId('undo-button').click();
    await expect.poll(() => debug(page).maxX()).toBeCloseTo(40, 3);
    await expect(page.getByTestId('redo-button')).toBeEnabled();
    await page.getByTestId('redo-button').click();
    await expect.poll(() => debug(page).maxX()).toBeCloseTo(50, 3);

    // The keyboard path too, with focus off the field.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Meta+z');
    await expect.poll(() => debug(page).maxX()).toBeCloseTo(40, 3);
    await page.keyboard.press('Meta+Shift+z');
    await expect.poll(() => debug(page).maxX()).toBeCloseTo(50, 3);
    // A width that is not a length is refused in its own row: the depth row is not marked, and the shape stays at the last good width.
    await page.getByTestId('param-expr-width').fill('5 kg');
    await page.getByTestId('param-expr-width').press('Enter');
    await expect(page.getByTestId('param-expr-width')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('param-expr-depth')).not.toHaveAttribute('aria-invalid', 'true');
    await expect.poll(() => debug(page).maxX()).toBeCloseTo(50, 3);
    expect(errors).toEqual([]);
  });
});

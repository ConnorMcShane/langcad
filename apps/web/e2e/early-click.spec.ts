// An early click is never lost. The project store opens in the background; a click made before it has opened (the
// sample part, a sketch, an edit typed at once) must be kept in the opened project, not dropped or overwritten.
// The opening is slowed on purpose with a test seam (fault-hook.ts: openDelayMs), so the window is wide and the
// check does not depend on machine load.

import { expect, test, type Page } from '@playwright/test';

type Point = [number, number, number];

interface ModelState {
  status: 'empty' | 'ok' | 'failed';
  busy: boolean;
  features: Record<string, { state: string }>;
}

interface DebugHook {
  modelling(): ModelState;
  bodies(): Record<string, { bounds: { min: Point; max: Point } | null }>;
}

const OPEN_DELAY_MS = 2500;

/** Makes the project database wait before it opens, in every load of this page. */
async function slowOpening(page: Page): Promise<void> {
  await page.addInitScript((ms: number) => {
    (globalThis as unknown as { __e2eOpenDelayMs: number }).__e2eOpenDelayMs = ms;
  }, OPEN_DELAY_MS);
}

const state = (page: Page) =>
  page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.modelling());

const projectMode = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __sketchProjects: { controller: { state: { mode: string } } } }).__sketchProjects.controller.state.mode,
  );

const bodies = (page: Page) =>
  page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.bodies());

test.describe('an early click is never lost', () => {
  test('a Sample part click made while the project is still opening is kept in the opened project', async ({ page }) => {
    await slowOpening(page);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    await page.goto('/');
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();

    // The project is still opening (the delay is OPEN_DELAY_MS): the click is made now, before the project is open.
    expect(await projectMode(page)).toBe('starting');
    await page.getByTestId('sample-part').click();

    // The project opens, and then the sample must still be there. Checking only while it is still starting is not
    // enough: the opened project replaces the document, so the check waits until the opening has finished.
    await expect.poll(async () => projectMode(page), { timeout: 15_000 }).not.toBe('starting');
    await expect.poll(async () => (await state(page)).status, { timeout: 5_000 }).toBe('ok');
    expect(Object.keys((await state(page)).features).length).toBeGreaterThan(0);
    await expect.poll(async () => (await bodies(page)).f1?.bounds != null, { timeout: 15_000 }).toBe(true);
    expect(errors).toEqual([]);
  });
});

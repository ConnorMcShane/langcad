// Projects with a sketch open and unfinished. The sketch's work is not in the document until it is finished, so the
// project layer asks before a switch drops it, and warns before a reload does. The finished document is never damaged.
import { expect, test, type Page } from '@playwright/test';

const status = (page: Page) => page.getByTestId('save-status');

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
}

/** Starts a sketch on Top and draws a rectangle, so the sketch has work in it that is not in the document. */
async function drawUnfinishedSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await expect.poll(async () => (await sketchSnapshot(page))?.entities.length ?? 0).toBeGreaterThan(0);
}

async function clickPlane(page: Page, p: { x: number; y: number }): Promise<void> {
  const px = await page.evaluate((q) => window.__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function sketchSnapshot(page: Page): Promise<{ entities: unknown[] } | null> {
  return page.evaluate(() => window.__sketchMode.snapshot());
}

async function featureCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __sketchStudio: { modelling(): { document: { features: unknown[] } } } }).__sketchStudio.modelling().document.features.length);
}

test('an unfinished sketch: saving keeps the finished model, a switch asks first, cancel keeps the sketch, discard switches', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await open(page);
  await drawUnfinishedSketch(page);
  // Saving with a sketch open saves the finished document. The open sketch is not saved, so the status says so.
  await page.keyboard.press('Control+s');
  await expect(status(page)).toHaveText('Saved, except the open sketch');
  expect(await featureCount(page)).toBe(0);

  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('sketch-dialog')).toBeVisible();
  expect(await sketchSnapshot(page)).not.toBeNull();

  await page.getByTestId('sketch-question-keep').click();
  await expect(page.getByTestId('sketch-dialog')).toBeHidden();
  expect((await sketchSnapshot(page))?.entities.length ?? 0).toBeGreaterThan(0);

  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('sketch-dialog')).toBeVisible();
  await page.getByTestId('sketch-question-discard').click();
  await expect(page.getByTestId('sketch-dialog')).toBeHidden();
  await expect.poll(() => sketchSnapshot(page)).toBeNull();
  await expect(status(page)).toHaveText('Saved');
});

test('an unfinished sketch makes the page leave warning fire; with no sketch it does not', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await open(page);
  const warns = () => page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(await warns()).toBe(false);
  await drawUnfinishedSketch(page);
  expect(await warns()).toBe(true);
  expect((await sketchSnapshot(page))?.entities.length ?? 0).toBeGreaterThan(0);
});

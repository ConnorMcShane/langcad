// P7-02 at 1280 px, with real clicks only: a loft between a 40 x 20 rectangle on Top and a 20 x 10 rectangle on an offset plane
// 30 mm above it, ruled. The ruled loft between two similar rectangles is a frustum: V = h/3 (A1 + A2 + sqrt(A1 A2)) =
// 30/3 (800 + 200 + 400) = 14000. Then save, reload, undo, and a changed size: the offset plane moves to 50 mm, which
// makes V = 50/3 (800 + 200 + 400) = 23333.3.
import { expect, test } from '@playwright/test';
import { drawRect, expectBodies, expectVolume, finishSketch, openFresh, reload, rowNamed, save, settle, startSketchOn, startSketchOnRow, bodies } from './sweep-helpers';

// These specs draw, save, reload, edit and undo in the browser: longer than the default 30 s under load.
test.setTimeout(90_000);

test('a ruled loft between two sections on an offset plane at 1280 px, saved, reloaded, undone, and moved to 50 mm', async ({ page }) => {
  const errors = await openFresh(page, 'p7-02-loft-1280');

  await startSketchOn(page, 'tree-plane-xy');
  await drawRect(page, { x: -20, y: -10 }, { x: 20, y: 10 });
  await finishSketch(page);

  // The offset plane: 30 mm above Top.
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-method-offset').click();
  await page.getByTestId('plane-distance').fill('30 mm');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);

  // The second section: a 20 x 10 rectangle on that plane, sketched from its row in the tree.
  await startSketchOnRow(page, rowNamed(page, 'Plane 1'));
  await drawRect(page, { x: -10, y: -5 }, { x: 10, y: 5 });
  await finishSketch(page);

  await page.getByTestId('new-sweep-menu').click();
  await page.getByTestId('new-loft').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-add-section').selectOption({ label: 'Sketch 1' });
  await page.getByTestId('field-add-section').selectOption({ label: 'Sketch 2' });
  await expect(page.getByTestId('section-list').locator('li')).toHaveCount(2);
  await page.getByTestId('loft-ruled').click();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);

  const [body] = await bodies(page);
  expectVolume(body!.volume, 14000);
  expect(body!.bounds.max[2]! - body!.bounds.min[2]!).toBeCloseTo(30, 2);
  expect(body!.bounds.max[0]).toBeCloseTo(20, 2);

  await save(page);
  await reload(page);
  await expectBodies(page, 1);
  expectVolume((await bodies(page))[0]!.volume, 14000);

  // The changed size: the offset plane moves to 50 mm, and the loft follows it.
  // A reference plane's row opens the plane dialog, not the feature dialog.
  await rowNamed(page, 'Plane 1').dblclick();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-distance').fill('50 mm');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => (await bodies(page))[0]!.bounds.max[2]! - (await bodies(page))[0]!.bounds.min[2]!).toBeCloseTo(50, 1);
  expectVolume((await bodies(page))[0]!.volume, 50 * (800 + 200 + Math.sqrt(800 * 200)) / 3);

  await page.getByTestId('undo-button').click();
  await expect.poll(async () => (await bodies(page))[0]!.bounds.max[2]! - (await bodies(page))[0]!.bounds.min[2]!).toBeCloseTo(30, 1);
  await settle(page);
  expect(errors).toEqual([]);
});

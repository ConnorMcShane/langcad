// P7-02 at 1280 px, with real clicks only: a 10 x 5 rectangle swept along the same two-leg path as the pipe, with a mitred corner.
// The mitred volume is the section area times the path length, 40 * 80 = 3200. Then save, reload, undo, and a round corner,
// which takes the corner square away and gives back the quarter disc: 3200 - (w/2)^2 h (1 - pi/4), w = 10 across the bend, h = 4.
// The corners are whole millimetres: the sketch snaps to the grid, and a corner at 2.5 mm would be drawn at 3 mm.
import { expect, test } from '@playwright/test';
import { drawLine, drawRect, editRow, expectBodies, expectVolume, finishSketch, openFresh, reload, rowNamed, save, settle, startSketchOn, bodies } from './sweep-helpers';
import { pressTool } from './support/tools';

const FRAME = 40 * 80;
const ROUND = FRAME - 25 * 4 * (1 - Math.PI / 4);

// These specs draw, save, reload, edit and undo in the browser: longer than the default 30 s under load.
test.setTimeout(90_000);

test('a mitred frame corner at 1280 px: draw, sweep, save, reload, undo, change to a round corner', async ({ page }) => {
  const errors = await openFresh(page, 'p7-02-frame-1280');

  await startSketchOn(page, 'tree-plane-xy');
  await drawLine(page, { x: 0, y: 0 }, { x: 40, y: 0 });
  await drawLine(page, { x: 40, y: 0 }, { x: 40, y: 40 });
  await finishSketch(page);

  // The section: 10 across the bend (Y, from -5 to 5) and 4 along it (Z, from -2 to 2), on the YZ plane at the origin.
  await startSketchOn(page, 'tree-plane-yz');
  await drawRect(page, { x: -5, y: -2 }, { x: 5, y: 2 });
  await finishSketch(page);

  await pressTool(page, 'new-sweep');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.locator('input[data-testid^="region-sk_"]:checked')).toHaveCount(1);
  await rowNamed(page, 'Sketch 1').click();
  await expect(page.getByTestId('path-curve-list').locator('li')).toHaveCount(2);
  await expect(page.getByTestId('field-corner')).toHaveValue('mitre');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);

  const [body] = await bodies(page);
  expectVolume(body!.volume, FRAME);
  expect(body!.bounds.min[1]).toBeCloseTo(-5, 2);
  expect(body!.bounds.max[1]).toBeCloseTo(40, 2);
  // The mitre reaches out by half the section's width across the bend (5 mm), past x = 40.
  expect(body!.bounds.max[0]).toBeCloseTo(45, 1);

  await save(page);
  await reload(page);
  await expectBodies(page, 1);
  expectVolume((await bodies(page))[0]!.volume, FRAME);

  // The changed value: the corner is rounded, which takes volume from the corner square.
  await editRow(page, 'Sweep');
  await page.getByTestId('field-corner').selectOption('round');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(async () => (await bodies(page))[0]!.volume).toBeLessThan(FRAME);
  expectVolume((await bodies(page))[0]!.volume, ROUND, 0.001);

  await page.getByTestId('undo-button').click();
  await expect.poll(async () => (await bodies(page))[0]!.volume).toBeCloseTo(FRAME, 0);
  await settle(page);
  expect(errors).toEqual([]);
});

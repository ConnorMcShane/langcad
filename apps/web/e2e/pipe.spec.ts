// P7-02 at 1280 px, with real clicks only: a circle of radius 3 swept along a path of two legs (40 mm along X, then 40 mm along Y)
// that meet in a mitred corner. Its volume is pi r^2 L = pi * 9 * 80. Then save, reload, undo, and a change to a round corner.
import { expect, test } from '@playwright/test';
import { drawCircle, drawLine, editRow, expectBodies, expectVolume, finishSketch, openFresh, reload, rowNamed, save, settle, startSketchOn, bodies } from './sweep-helpers';
import { pressTool } from './support/tools';

const PIPE = Math.PI * 9 * 80;

// The pipe draws two lines and a circle, sweeps, saves, reloads, edits and undoes: longer than the default 30 s.
test.setTimeout(90_000);

test('a pipe along a bent path at 1280 px: draw, sweep, save, reload, undo, change the corner', async ({ page }) => {
  const errors = await openFresh(page, 'pipe');

  // The path: two lines on Top, from the origin along X and then up Y.
  await startSketchOn(page, 'tree-plane-xy');
  await drawLine(page, { x: 0, y: 0 }, { x: 40, y: 0 });
  await drawLine(page, { x: 40, y: 0 }, { x: 40, y: 40 });
  await finishSketch(page);

  // The profile: a circle of radius 3 on the YZ plane at the origin, the plane the path starts in.
  await startSketchOn(page, 'tree-plane-yz');
  await drawCircle(page, { x: 0, y: 0 }, 3);
  await finishSketch(page);

  await pressTool(page, 'new-sweep');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.locator('input[data-testid^="region-sk_"]:checked')).toHaveCount(1);
  // A click on the path sketch's row takes its two curves, in the order drawn.
  await rowNamed(page, 'Sketch 1').click();
  await expect(page.getByTestId('path-curve-list').locator('li')).toHaveCount(2);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);

  // Hand values: the mitred pipe is the circle's area times the length of the path; the outer corner reaches 3 mm past x = 40.
  const [body] = await bodies(page);
  // A circle is tessellated for the volume the viewport reads, so the curved solid gets half a per cent.
  expectVolume(body!.volume, PIPE, 0.005);
  expect(body!.bounds.min[0]).toBeCloseTo(0, 2);
  expect(body!.bounds.max[0]).toBeCloseTo(43, 1);
  expect(body!.bounds.min[1]).toBeCloseTo(-3, 2);
  expect(body!.bounds.max[1]).toBeCloseTo(40, 2);
  expect(body!.bounds.min[2]).toBeCloseTo(-3, 2);
  expect(body!.bounds.max[2]).toBeCloseTo(3, 2);

  await save(page);
  await reload(page);
  await expectBodies(page, 1);
  const [saved] = await bodies(page);
  expectVolume(saved!.volume, PIPE, 0.005);

  // Changed setting: a round corner. The pipe has no size field; its profile is a sketch. The round join takes away the overlap
  // of the two legs' ends (4/3 r^3 = 36 for r 3) and adds the corner's sphere wedge (9 pi for a right angle), so the round
  // pipe is about 7.7 mm^3 smaller than the mitred one. The reading is from the tessellated mesh, so it is within half a per cent.
  await editRow(page, 'Sweep');
  await page.getByTestId('field-corner').selectOption('round');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(async () => (await bodies(page))[0]!.volume).toBeLessThan(PIPE * 1.001);
  expectVolume((await bodies(page))[0]!.volume, PIPE - (36 - 9 * Math.PI), 0.005);

  // Undo takes the corner change back: the mitred pipe again. The reload cleared the history, so the sweep itself is not undone here.
  await page.getByTestId('undo-button').click();
  await expect.poll(async () => Math.abs((await bodies(page))[0]!.volume - PIPE) / PIPE).toBeLessThan(0.005);
  await expectBodies(page, 1);
  await settle(page);
  expect(errors).toEqual([]);
});

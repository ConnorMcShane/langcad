// P8-06 at 1280 px with real clicks in the view: Rotate picks a straight line drawn in a sketch as its axis, as the sweep path is
// picked. The block is 60 x 60 x 10 mm (volume 36000 mm3) from -30 to 30 in X and Y, 0 to 10 in Z. The axis is a line along X at
// y = 45, z = 0, drawn from x = -30 to x = 30 (so it runs +X), clear of the block's own outline: a pick on a shared edge would take
// the block's sketch line instead, which is correct but not what this spec shows. The turn about the top edge is in the kernel
// spec (packages/document/tests/rotate-sketch-axis.test.ts).
//   - Rotate 90 deg about it keeps the volume at 36000 mm3. Each point turns by the hand rule: y 35 .. 45, z -75 .. -15 mm.
//   - Escape stops the pick and keeps the dialog open.
//   - A circle is refused as an axis, in words.

import { expect, test, type Page } from '@playwright/test';
import { drawCircle, drawLine, drawRect, expectBodies, expectVolume, finishSketch, openFresh, settle, startSketchOn, bodies } from './sweep-helpers';
import { pressTool } from './support/tools';

const BLOCK = 60 * 60 * 10;

test.setTimeout(120_000);

/** A click in the 3D view on a model point: its pixel comes from the viewport's own projection (a dev hook). */
async function clickModel(page: Page, p: [number, number, number]): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number } } }).__sketchStudio.project(q), p);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('the viewport is not on screen');
  await page.mouse.move(box.x + px.x, box.y + px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** The 60 x 60 x 10 block, and then a sketch with one line along X at y = 45 on the XY plane, clear of the block. */
async function blockAndAxisLine(page: Page): Promise<void> {
  await startSketchOn(page, 'tree-plane-xy');
  await drawRect(page, { x: -30, y: -30 }, { x: 30, y: 30 });
  await finishSketch(page);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await settle(page);
  await expectBodies(page, 1);
  await startSketchOn(page, 'tree-plane-xy');
  await drawLine(page, { x: -30, y: 45 }, { x: 30, y: 45 });
  await finishSketch(page);
  await settle(page);
}

test('Rotate about a sketch line picked in the view: the volume stays 36000 mm3 and the block turns about that line', async ({ page }) => {
  const errors = await openFresh(page, 'p8-06-sketch-axis');
  await blockAndAxisLine(page);

  await pressTool(page, 'new-rotate');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toHaveAttribute('data-kind', 'rotate');
  await settle(page);
  await page.getByTestId('pick-axis-line').click();
  await expect(page.getByTestId('pick-axis-hint')).toBeVisible();
  // A point on the line (x = 0, y = 45, z = 0): the pick takes the sketch line it is on.
  await clickModel(page, [0, 45, 0]);
  await expect(page.getByTestId('pick-axis-hint')).toHaveCount(0);
  await expect(page.getByTestId('rotate-kept-axis')).toContainText('the line of Sketch');
  await page.getByTestId('field-angle').fill('90 deg');
  await expect(page.getByTestId('transform-summary')).toContainText('about the line of Sketch');
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await settle(page);

  await expectBodies(page, 1);
  expectVolume((await bodies(page))[0]!.volume, BLOCK);
  // The block is turned +90 deg about the line (dy = y - 45 in -75 .. -15, dz = z in 0 .. 10): y' = -dz and z' = dy, so
  // y is 35 .. 45 and z is -75 .. -15 mm.
  await expect
    .poll(async () => {
      const b = (await bodies(page))[0]!.bounds;
      return [b.min[1], b.max[1], b.min[2], b.max[2]].map((v) => Math.round((v ?? NaN) * 100) / 100);
    })
    .toEqual([35, 45, -75, -15]);
  expect(errors).toEqual([]);
});

test('Escape stops the line pick and keeps the Rotate dialog open', async ({ page }) => {
  const errors = await openFresh(page, 'p8-06-sketch-axis-escape');
  await blockAndAxisLine(page);

  await pressTool(page, 'new-rotate');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('pick-axis-line').click();
  await expect(page.getByTestId('pick-axis-hint')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pick-axis-hint')).toHaveCount(0);
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a circle picked as the axis is refused in words, and the Rotate keeps its X, Y or Z choice', async ({ page }) => {
  const errors = await openFresh(page, 'p8-06-sketch-axis-circle');
  await blockAndAxisLine(page);
  await startSketchOn(page, 'tree-plane-xy');
  await drawCircle(page, { x: 0, y: 60 }, 5);
  await finishSketch(page);
  await settle(page);

  await pressTool(page, 'new-rotate');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('pick-axis-line').click();
  await clickModel(page, [5, 60, 0]);
  await expect(page.getByTestId('pick-axis-error')).toContainText('not a straight line');
  await expect(page.getByTestId('field-axis-Z')).toBeVisible();
  await page.getByTestId('field-axis-X').check();
  await expect(page.getByTestId('field-axis-X')).toBeChecked();
  expect(errors).toEqual([]);
});

// P8-04 at 1280 x 800 with real clicks in the view: Thicken and Rib from the Modify group, on a 60 x 60 x 10 mm block (36000 mm3).
//   - Thicken: the top face (z = 10) is picked in the view and thickened outward by 2 mm. The wall adds 2 x 60 x 60 = 7200 mm3,
//     so the body is 43200 mm3.
//   - Rib: a 60 mm line on the XY plane along the block's back edge (y = 30). A centred 2 mm rib, 5 mm deep, puts 1 mm of its
//     thickness outside the block: 1 x 60 x 5 = 300 mm3 more, so the body is 36300 mm3.

import { expect, test, type Page } from '@playwright/test';
import { bodies, drawLine, drawRect, expectBodies, expectVolume, finishSketch, openFresh, settle, startSketchOn } from './sweep-helpers';
import { pressTool } from './support/tools';

test.setTimeout(120_000);

const BLOCK = 60 * 60 * 10;
const THICKENED = BLOCK + 2 * 60 * 60;
const RIBBED = BLOCK + 1 * 60 * 5;

/** A click in the 3D view on a model point: its pixel comes from the viewport's own projection (a dev hook). */
async function clickModel(page: Page, p: [number, number, number]): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number } } }).__sketchStudio.project(q), p);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('the viewport is not on screen');
  await page.mouse.move(box.x + px.x, box.y + px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** The 60 x 60 mm block on the XY plane, extruded 10 mm with real clicks. */
async function makeBlock(page: Page): Promise<void> {
  await startSketchOn(page, 'tree-plane-xy');
  await drawRect(page, { x: -30, y: -30 }, { x: 30, y: 30 });
  await finishSketch(page);
  await settle(page);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await expectBodies(page, 1);
  await settle(page);
}

test('the Modify group under More holds Thicken, Draft, Rib and Surface, each by its name', async ({ page }) => {
  const errors = await openFresh(page, 'p8-04-group-1280');
  await page.getByTestId('toolbar-more').click();
  const group = page.getByRole('group', { name: 'Modify' });
  for (const name of ['Thicken', 'Draft', 'Rib', 'Surface']) {
    await expect(group.getByRole('menuitem', { name, exact: true })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('a block with its top face thickened outward by 2 mm: the wall adds 7200 mm3, so the body is 43200 mm3', async ({ page }) => {
  const errors = await openFresh(page, 'p8-04-thicken-1280');
  await makeBlock(page);
  expectVolume((await bodies(page))[0]!.volume, BLOCK);

  await pressTool(page, 'new-thicken');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toHaveAttribute('data-kind', 'thicken');
  // The top face, at the middle of the block: the input view is the one the faces are picked on.
  await clickModel(page, [0, 0, 10]);
  await expect(page.getByTestId('face-count')).toContainText('1 picked');
  await page.getByTestId('field-thickness').fill('2 mm');
  await expect(page.getByTestId('thicken-summary')).toContainText('Thicken 1 face of');
  await expect(page.getByTestId('thicken-summary')).toContainText('outward by 2 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await settle(page);

  await expectBodies(page, 1);
  await expect.poll(async () => Math.abs((await bodies(page))[0]!.volume - THICKENED) / THICKENED).toBeLessThan(0.001);
  expectVolume((await bodies(page))[0]!.volume, THICKENED);
  expect(errors).toEqual([]);
});

test('a rib on a sketch line along the block back edge: a centred 2 mm rib, 5 mm deep, adds 300 mm3 to the block', async ({ page }) => {
  const errors = await openFresh(page, 'p8-04-rib-1280');
  await makeBlock(page);
  await startSketchOn(page, 'tree-plane-xy');
  await drawLine(page, { x: -30, y: 30 }, { x: 30, y: 30 });
  await finishSketch(page);
  await settle(page);

  await pressTool(page, 'new-rib');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toHaveAttribute('data-kind', 'rib');
  // The sketch with the line is the last sketch in the list (the block's sketch comes first).
  const sketch = page.getByTestId('field-chain-sketch');
  const options = await sketch.locator('option').count();
  await sketch.selectOption({ index: options - 1 });
  await expect(page.getByTestId('chain-curve-list').locator('li')).toHaveCount(1);
  await expect(page.getByTestId('rib-summary')).toContainText('Add a rib 2 mm thick (centred), 5 mm deep');
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await settle(page);

  await expectBodies(page, 1);
  await expect.poll(async () => Math.abs((await bodies(page))[0]!.volume - RIBBED) / RIBBED).toBeLessThan(0.001);
  expectVolume((await bodies(page))[0]!.volume, RIBBED);
  expect(errors).toEqual([]);
});

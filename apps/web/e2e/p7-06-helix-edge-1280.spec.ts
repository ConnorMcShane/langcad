// P7-06 at 1280 px, with real clicks only: a bolt shaft (a circle of radius 4 extruded 30 mm) and a spring whose helix starts on
// the shaft's top circular edge, picked in the view. The helix takes the circle's centre (0, 0, 30) and radius 4, rises 6 mm a
// turn for three turns; a circle of radius 1 at its start (4, 0, 30) is swept along it. The profile lies on XZ, tilted from the
// helix's normal plane by the lead angle, so the spring's volume is 24 pi^2 (see packages/document/tests/p7-06-helix-edge.test.ts).
// Then save, reload, and undo the helix's start.
import { expect, test, type Page } from '@playwright/test';
import { drawCircle, expectBodies, expectVolume, finishSketch, openFresh, reload, rowNamed, save, settle, startSketchOn, bodies } from './p7-02-helpers';

const SPRING = 24 * Math.PI * Math.PI;
const SHAFT = Math.PI * 16 * 30;

test.setTimeout(120_000);

type Hook = { __sketchStudio: { project(p: number[]): { x: number; y: number } } };

/** A click in the 3D view on a model point, at the pixel the viewport projects it to. */
async function clickModel(page: Page, p: [number, number, number]): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hook).__sketchStudio.project(q), p);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('the viewport is not on screen');
  await page.mouse.move(box.x + px.x, box.y + px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function topView(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('5');
  await page.getByTestId('fit-view').click();
  await settle(page);
}

test('a spring whose helix starts on the top edge of a bolt shaft, picked in the view; saved and reloaded', async ({ page }) => {
  const errors = await openFresh(page, 'p7-06-helix-edge-1280');

  // The shaft: a circle of radius 4 on the Top plane, extruded 30 mm as a new body.
  await startSketchOn(page, 'tree-plane-xy');
  await drawCircle(page, { x: 0, y: 0 }, 4);
  await finishSketch(page);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('30 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);
  expectVolume((await bodies(page))[0]!.volume, SHAFT, 0.02);
  await settle(page);

  // The helix: from the Sweep menu, pitch 6 mm, and its start picked on the top circular edge in the view.
  await page.getByTestId('new-sweep-menu').click();
  await page.getByTestId('new-helix').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-pitch').fill('6 mm');
  await page.getByTestId('helix-pick-edge').click();
  await expect(page.getByTestId('helix-edge-hint')).toBeVisible();
  await topView(page);
  // The rim of the top circle, at its front: (0, -4, 30). The pick takes the edge, not the face.
  await clickModel(page, [0, -4, 30]);
  await expect(page.getByTestId('helix-edge-note')).toBeVisible();
  await expect(page.getByTestId('helix-edge-hint')).toHaveCount(0);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect(rowNamed(page, 'Helix')).toBeVisible();
  await expectBodies(page, 1);

  // The profile: a circle of radius 1 on XZ at (4, 30), the helix's start (the XZ plane maps local (x, y) to model (X, Z)).
  await startSketchOn(page, 'tree-plane-xz');
  await drawCircle(page, { x: 4, y: 30 }, 1);
  await finishSketch(page);
  await settle(page);

  await page.getByTestId('new-sweep').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('path-helix').check();
  await rowNamed(page, 'Helix').click();
  await expect(page.getByTestId('field-helix')).not.toHaveValue('');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 2);
  await settle(page);
  const spring = async () => (await bodies(page)).map((b) => b.volume).find((v) => Math.abs(v - SPRING) / SPRING < 0.03);
  expect(await spring()).toBeDefined();

  await save(page);
  await reload(page);
  await expectBodies(page, 2);
  expect(await spring()).toBeDefined();
  await settle(page);
  expect(errors).toEqual([]);
});

test('a helix start picked again after it was cleared: the old edge is not reused, the click picks', async ({ page }) => {
  const errors = await openFresh(page, 'p7-06-helix-repick-1280');
  await startSketchOn(page, 'tree-plane-xy');
  await drawCircle(page, { x: 0, y: 0 }, 4);
  await finishSketch(page);
  await page.getByTestId('new-extrude').click();
  await page.getByTestId('field-distance').fill('30 mm');
  await page.getByTestId('dialog-ok').click();
  await expectBodies(page, 1);
  await settle(page);

  await page.getByTestId('new-sweep-menu').click();
  await page.getByTestId('new-helix').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('helix-pick-edge').click();
  await topView(page);
  await clickModel(page, [0, -4, 30]);
  await expect(page.getByTestId('helix-edge-note')).toBeVisible();

  // Clear it, then pick again without clicking the view yet: nothing is picked until the next click.
  await page.getByTestId('helix-use-axis').click();
  await expect(page.getByTestId('helix-edge-note')).toHaveCount(0);
  await page.getByTestId('helix-pick-edge').click();
  await expect(page.getByTestId('helix-edge-hint')).toBeVisible();
  await expect(page.getByTestId('helix-edge-note')).toHaveCount(0);
  await clickModel(page, [0, -4, 30]);
  await expect(page.getByTestId('helix-edge-note')).toBeVisible();
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await settle(page);
  expect(errors).toEqual([]);
});

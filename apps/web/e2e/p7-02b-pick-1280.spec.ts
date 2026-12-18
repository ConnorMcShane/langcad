// P7-02b at 1280 px, with real clicks in the view: the sweep path is picked by clicking a sketch line (its chain is taken),
// and a helix is picked by clicking its curve. The pipe's volume is pi r^2 L = pi * 9 * 80, the spring's pi * 2^2 * L.
import { expect, test, type Page } from '@playwright/test';
import { drawCircle, drawLine, expectBodies, expectVolume, finishSketch, openFresh, settle, startSketchOn, bodies } from './p7-02-helpers';

const PIPE = Math.PI * 9 * 80;
const TURN = Math.hypot(2 * Math.PI * 10, 6);
const SPRING_3 = Math.PI * 4 * 3 * TURN;

test.setTimeout(90_000);

/** A click in the 3D view on a model point: its pixel comes from the viewport's own projection (a dev hook). */
async function clickModel(page: Page, p: [number, number, number]): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number } } }).__sketchStudio.project(q), p);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('the viewport is not on screen');
  await page.mouse.move(box.x + px.x, box.y + px.y);
  await page.mouse.down();
  await page.mouse.up();
}

test('a pipe whose path is picked by clicking one leg in the view: the leg and its connected leg are taken', async ({ page }) => {
  const errors = await openFresh(page, 'p7-02b-pick-pipe-1280');
  await startSketchOn(page, 'tree-plane-xy');
  await drawLine(page, { x: 0, y: 0 }, { x: 40, y: 0 });
  await drawLine(page, { x: 40, y: 0 }, { x: 40, y: 40 });
  await finishSketch(page);
  await startSketchOn(page, 'tree-plane-yz');
  await drawCircle(page, { x: 0, y: 0 }, 3);
  await finishSketch(page);
  await settle(page);

  await page.getByTestId('new-sweep').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('pick-path').click();
  await expect(page.getByTestId('pick-path-hint')).toBeVisible();
  // The middle of the first leg: the chain is the two legs, so the list has both.
  await clickModel(page, [20, 0, 0]);
  await expect(page.getByTestId('path-curve-list').locator('li')).toHaveCount(2);
  await expect(page.getByTestId('pick-path-hint')).toHaveCount(0);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);
  expectVolume((await bodies(page))[0]!.volume, PIPE, 0.005);
  await settle(page);
  expect(errors).toEqual([]);
});

test('a spring whose helix is picked by clicking its curve in the view, then swept', async ({ page }) => {
  const errors = await openFresh(page, 'p7-02b-pick-spring-1280');
  await page.getByTestId('new-sweep-menu').click();
  await page.getByTestId('new-helix').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-pitch').fill('6 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await startSketchOn(page, 'tree-plane-xz');
  await drawCircle(page, { x: 10, y: 0 }, 2);
  await finishSketch(page);
  await settle(page);

  await page.getByTestId('new-sweep').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('path-helix').check();
  await page.getByTestId('pick-path').click();
  // A quarter turn up the helix (right hand, radius 10, pitch 6): the point (0, 10, 1.5), away from the profile.
  await clickModel(page, [0, 10, 1.5]);
  await expect(page.getByTestId('field-helix')).not.toHaveValue('');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);
  expectVolume((await bodies(page))[0]!.volume, SPRING_3, 0.02);
  await settle(page);
  expect(errors).toEqual([]);
});

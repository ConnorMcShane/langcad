// P7-06 at 1280 px, with real clicks only: a round bead of radius 2 swept along three top edges of a 40 x 30 x 20 mm block. The
// edges are picked in the view: a click takes an edge with its tangent chain, and Shift adds the next edge. The bead runs from
// the front corner (0, 0, 20) along the front, the right and the back edge: its volume is pi r^2 times the path, 110 mm, so
// pi * 4 * 110. Then save and reload, the block made 60 mm wide on its sketch (the profile is then refused in words: it no
// longer sits where the path starts), and undo.
import { expect, test, type Page } from '@playwright/test';
import { clickSketch, drawCircle, drawRect, expectBodies, expectVolume, finishSketch, openFresh, reload, rowNamed, save, settle, startSketchOn, bodies } from './sweep-helpers';
import { pressTool } from './support/tools';

const BEAD_3_EDGES = Math.PI * 4 * 110;
const BLOCK = 40 * 30 * 20;

test.setTimeout(120_000);

type Hook = { __sketchStudio: { project(p: number[]): { x: number; y: number }; viewport(): { animating: boolean } } };

/** A click in the 3D view on a model point, at the pixel the viewport projects it to. */
async function clickModel(page: Page, p: [number, number, number]): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hook).__sketchStudio.project(q), p);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('the viewport is not on screen');
  await page.mouse.move(box.x + px.x, box.y + px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** A click with Shift held: adds the chain of the edge to the path, or takes it out when it is already in. */
async function shiftClickModel(page: Page, p: [number, number, number]): Promise<void> {
  await page.keyboard.down('Shift');
  try {
    await clickModel(page, p);
  } finally {
    await page.keyboard.up('Shift');
  }
}

/** The top view, fitted, at rest, so the top edges are seen from above. */
async function topView(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('5');
  await page.getByTestId('fit-view').click();
  await settle(page);
}

test('a bead on three top edges of a block at 1280 px: picked in the view, saved, reloaded, the block resized (refused in words), undone', async ({ page }) => {
  const errors = await openFresh(page, 'p7-06-bead-1280');

  // The block: a 40 x 30 rectangle on the XY plane, extruded 20 mm as a new body.
  await startSketchOn(page, 'tree-plane-xy');
  await drawRect(page, { x: 0, y: 0 }, { x: 40, y: 30 });
  await finishSketch(page);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('20 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);
  expectVolume((await bodies(page))[0]!.volume, BLOCK, 0.02);

  // The profile: a circle of radius 2 on the YZ plane, centred at (y 0, z 20): the front corner, where the path starts.
  await startSketchOn(page, 'tree-plane-yz');
  await drawCircle(page, { x: 0, y: 20 }, 2);
  await finishSketch(page);
  await settle(page);

  await pressTool(page, 'new-sweep');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('path-edges').check();
  await expect(page.getByTestId('path-edges-count')).toHaveText('No edges picked yet.');
  await topView(page);

  // The front top edge (y 0), then the right (x 40) and the back (y 30) with Shift: three chains, one path.
  await clickModel(page, [20, 0, 20]);
  await expect(page.getByTestId('path-edges-count')).toHaveText('1 edge picked.');
  await shiftClickModel(page, [40, 15, 20]);
  await expect(page.getByTestId('path-edges-count')).toHaveText('2 edges picked.');
  await shiftClickModel(page, [20, 30, 20]);
  await expect(page.getByTestId('path-edges-count')).toHaveText('3 edges picked.');

  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 2);
  await settle(page);
  const beadVolume = () => bodies(page).then((bs) => bs.map((b) => b.volume).find((v) => Math.abs(v - BEAD_3_EDGES) / BEAD_3_EDGES < 0.03));
  expect(await beadVolume()).toBeDefined();

  await save(page);
  await reload(page);
  await expectBodies(page, 2);
  expect(await beadVolume()).toBeDefined();

  // Reopened, the sweep shows its three edges as its picks.
  await rowNamed(page, 'Sweep 1').dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('path-edges-count')).toHaveText('3 edges picked.');
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await settle(page);

  // The block made 60 mm wide on its sketch. The solver grows the rectangle about its middle, so its front corner moves from
  // x 0 to about x -11 and the profile (at x 0) no longer sits where the path starts. The sweep is refused in words, and the
  // bead is not guessed to a new place.
  await rowNamed(page, 'Sketch 1').dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await page.keyboard.press('d');
  await clickSketch(page, { x: 20, y: 0 });
  await clickSketch(page, { x: 20, y: -4 });
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
  await page.keyboard.type('60');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await expect(page.getByText(/does not sit where the path starts/).first()).toBeVisible({ timeout: 15_000 });

  // Undo takes the width back: the bead is built again on its three edges.
  await page.getByTestId('undo-button').click();
  await expect(page.getByText(/does not sit where the path starts/)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await bodies(page)).some((b) => Math.abs(b.volume - BEAD_3_EDGES) / BEAD_3_EDGES < 0.03)).toBe(true);
  await expect.poll(async () => (await bodies(page)).some((b) => Math.abs(b.volume - BLOCK) / BLOCK < 0.02)).toBe(true);
  await settle(page);
  expect(errors).toEqual([]);
});

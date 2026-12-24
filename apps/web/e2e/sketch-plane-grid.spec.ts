// P3-07b: while a sketch is open, the grid lies in the sketch plane, as on Top. Checked on the origin planes (Top, Front,
// Right), on a top face, a side face and the bottom. The grid's plane must equal the sketch frame's plane (origin, x, y and
// normal); the snap lattice is measured in the same frame. Screenshots are kept for review.

import { expect, test, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
interface Frame { origin: V3; x: V3; y: V3; normal: V3 }
interface GridPlane { origin: V3; x: V3; y: V3; normal: V3 }
interface LocalWindow {
  __sketchMode: { planeToPixel(p: Pt): Pt | null; frame(): Frame | null };
  __sketchStudio: {
    viewport(): { animating: boolean };
    gridPlane(): GridPlane | null;
    project(p: V3): Pt;
    pickCanvas(x: number, y: number): { kind: string; key?: string } | null;
    bodies(): unknown[];
  };
}

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p307b/';

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
}

async function click(page: Page, px: Pt): Promise<void> {
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function worldPx(page: Page, p: V3): Promise<Pt> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  const c = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.project(q), p);
  return { x: box!.x + c.x, y: box!.y + c.y };
}

/**
 * The page position of a world point on a body's face, once that face is the one picked there: a face of the body
 * (not an edge, not a plane), whose key contains `keyPart` when given. A body is picked only after its pick index is built,
 * in a worker, a moment after the body appears; until then a press falls through to an origin plane.
 */
async function facePx(page: Page, p: V3, keyPart?: string): Promise<Pt> {
  await expect
    .poll(() =>
      page.evaluate(
        ({ q, keyPart }) => {
          const h = (window as unknown as LocalWindow).__sketchStudio;
          const c = h.project(q);
          const it = h.pickCanvas(c.x, c.y);
          if (!it || it.kind !== 'face') return 'not a face: ' + (it?.kind ?? 'nothing');
          if (keyPart !== undefined && !(it.key ?? '').includes(keyPart)) return 'another face: ' + it.key;
          return 'face';
        },
        { q: p, keyPart },
      ),
    )
    .toBe('face');
  return worldPx(page, p);
}

async function frameOf(page: Page): Promise<Frame> {
  const f = await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.frame());
  if (!f) throw new Error('no sketch frame: the sketch is not open');
  return f;
}

async function gridOf(page: Page): Promise<GridPlane | null> {
  return page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.gridPlane());
}

function expectVec(actual: readonly number[], expected: readonly number[]): void {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i]!, 6);
}

/** The grid lies in the sketch's plane: same origin, x, y and normal. */
async function expectGridInSketchPlane(page: Page): Promise<Frame> {
  const frame = await frameOf(page);
  const grid = await gridOf(page);
  expect(grid).not.toBeNull();
  expectVec(grid!.origin, frame.origin);
  expectVec(grid!.x, frame.x);
  expectVec(grid!.y, frame.y);
  expectVec(grid!.normal, frame.normal);
  return frame;
}

async function cancelSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-cancel').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  expect(await gridOf(page)).toBeNull();
}

test('the sketch grid lies in the sketch plane: origin planes, a top face, a side face and the bottom', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('grid-plane-init')) {
      window.localStorage.clear();
      window.sessionStorage.setItem('grid-plane-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();

  // 1. The origin planes. Top is the ground: the grid is at z = 0 with normal +Z.
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await settle(page);
  expect(await expectGridInSketchPlane(page)).toMatchObject({ normal: [0, 0, 1] });
  await cancelSketch(page);

  // The Front and Right planes: the grid must stand in them, not lie on the ground.
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xz').click();
  await settle(page);
  await expectGridInSketchPlane(page);
  await page.screenshot({ path: SHOTS + 'grid-front-plane.png' });
  await cancelSketch(page);

  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-yz').click();
  await settle(page);
  await expectGridInSketchPlane(page);
  await page.screenshot({ path: SHOTS + 'grid-right-plane.png' });
  await cancelSketch(page);

  // 2. A block of 60 x 40 x 10 mm, to sketch on its faces.
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await settle(page);
  await page.keyboard.press('r');
  await click(page, await worldPx(page, [-30, -20, 0]));
  await click(page, await worldPx(page, [30, 20, 0]));
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await settle(page);

  // 3. The top face (+Z, z = 10): the grid is on the face, at its height.
  await page.getByTestId('sketch-start').click();
  await settle(page);
  // The view is set, not left to the camera's last turn: from the Top view the top face faces the eye. After an extrude
  // the camera can be side-on, where the same point is the side face.
  await page.keyboard.press('5');
  await settle(page);
  await click(page, await facePx(page, [-20, 10, 10], 'cap:top'));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  await settle(page);
  const top = await expectGridInSketchPlane(page);
  expect(top.normal[2]).toBeCloseTo(1, 6);
  expect(top.origin[2]).toBeCloseTo(10, 6);
  await cancelSketch(page);

  // 4. The +X side face (x = 30): the grid stands in the side face, not on the ground.
  await page.getByTestId('sketch-start').click();
  await settle(page);
  // The Right view faces the +X side face.
  await page.keyboard.press('4');
  await settle(page);
  await click(page, await facePx(page, [30, 0, 5]));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  await settle(page);
  const side = await expectGridInSketchPlane(page);
  expect(side.normal[0]).toBeCloseTo(1, 6);
  await page.screenshot({ path: SHOTS + 'grid-side-face.png' });
  await cancelSketch(page);

  // 5. The bottom (-Z, z = 0): from below, key 6.
  await page.keyboard.press('6');
  await settle(page);
  await page.getByTestId('sketch-start').click();
  await settle(page);
  await click(page, await worldPx(page, [0, 0, 0]));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  await settle(page);
  const bottom = await expectGridInSketchPlane(page);
  expect(bottom.normal[2]).toBeCloseTo(-1, 6);
  await page.screenshot({ path: SHOTS + 'grid-bottom-face.png' });
  await cancelSketch(page);
});

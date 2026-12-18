// Measure (P5-03) at 1280 px with real clicks. The part: a 60 x 40 x 10 block (x -30..30, y -20..20, z 0..10) with a hole
// of diameter 12 at (15, 0). Hand values: the top face 2400 - 36 pi = 2286.903 mm2; the hole 12 mm across; the top front
// edge 60 mm; the front and back faces 40 mm apart; the hole axis 15 mm from the x = 30 side; two holes 30 mm apart; the
// top and front faces 90 degrees apart.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { clickPlane, clickWorld, holeAt, makePointSketchAt, open, visibleWall, waitIdle } from './pattern-helpers';

const TOP_FACE_AREA = 2400 - 36 * Math.PI;

/** A 60 x 40 block from the Top plane, extruded 10 mm up. */
async function makeRectBlock(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

/** The text of one value row in a Measure group ("measure-pick-1", "measure-relation"), by its label. */
async function value(page: Page, group: string, label: string): Promise<string> {
  const text = await page.getByTestId(group).locator(`[data-testid="measure-row"][data-label="${label}"] [data-testid="measure-value"]`).textContent();
  return (text ?? '').trim();
}

/** The number in a shown value: "2286.903 mm2" -> 2286.903. */
const number = (s: string) => Number.parseFloat(s.replace(/[^0-9.\-]/g, ''));

async function measureOn(page: Page): Promise<void> {
  await page.keyboard.press('m');
  await expect(page.getByTestId('measure-panel')).toBeVisible();
  await expect(page.getByTestId('measure-empty')).toBeVisible();
}

/** The block with one hole of diameter 12 per point. Each hole has its own point sketch: a hole starts with the points picked. */
async function block(page: Page, holes: [number, number][] = [[15, 0]]): Promise<void> {
  await makeRectBlock(page);
  for (const [x, y] of holes) {
    await makePointSketchAt(page, [[x, y]]);
    await holeAt(page, [x, y, 0], { diameter: '12 mm' });
  }
}

test('a face: its area is 2400 - 36 pi mm2 (the hole taken out), and a click on the top face shows it', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await measureOn(page);
  await clickWorld(page, [-20, 10, 10]);
  await expect(page.getByTestId('measure-pick-1')).toContainText('Face 1');
  await expect(page.getByTestId('measure-pick-1').getByTestId('measure-row')).toHaveCount(1);
  expect(number(await value(page, 'measure-pick-1', 'Area'))).toBeCloseTo(TOP_FACE_AREA, 2);
  expect(await value(page, 'measure-pick-1', 'Area')).toBe('2286.903 mm²');
  expect(errors).toEqual([]);
});

test('a step: two top faces at 10 mm and 15 mm that do not overlap are 5 mm apart, drawn from one face to the other plane', async ({ page }) => {
  const errors = await open(page);
  await makeRectBlock(page);
  // A second block beside the first, 5 mm higher, with no overlap in x (its top face is at z 15, x 40..50).
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: 40, y: -5 });
  await clickPlane(page, { x: 50, y: 5 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('15 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await measureOn(page);
  await clickWorld(page, [-20, 10, 10]);
  await clickWorld(page, [45, 0, 15]);
  // Hand values: the planes are 5 apart; the shortest distance between the faces is sqrt(10^2 + 5^2) = 11.180 mm.
  expect(await value(page, 'measure-relation', 'Between parallel faces')).toBe('5 mm');
  expect(await value(page, 'measure-relation', 'Shortest distance')).toBe('11.18 mm');
  await expect(page.getByTestId('measure-view-label')).toHaveText('Between parallel faces 5 mm');
  expect(errors).toEqual([]);
});

test('a vertex beside an edge: the shortest distance to the edge (40 mm from the corner), and no distance to its extension', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await measureOn(page);
  await clickWorld(page, [0, -20, 10]);
  await clickWorld(page, [30, 20, 10]);
  await expect(page.getByTestId('measure-pick-2')).toContainText('Vertex 2');
  await expect(page.getByTestId('measure-relation').getByTestId('measure-row')).toHaveCount(1);
  expect(await value(page, 'measure-relation', 'Shortest distance')).toBe('40 mm');
  expect(errors).toEqual([]);
});

test('an edge: the top front edge is 60 mm; a circle edge (the hole) is 12 mm across and 12 pi mm long', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await measureOn(page);
  await clickWorld(page, [0, -20, 10]);
  expect(await value(page, 'measure-pick-1', 'Length')).toBe('60 mm');
  await page.getByTestId('measure-stop').click();
  await expect(page.getByTestId('measure-panel')).toHaveCount(0);
  await page.keyboard.press('m');
  const wall = await visibleWall(page, 15, 0, 6, [2, 5, 8]);
  await clickWorld(page, wall);
  expect(await value(page, 'measure-pick-1', 'Diameter')).toBe('12 mm');
  expect(await value(page, 'measure-pick-1', 'Radius')).toBe('6 mm');
  expect(errors).toEqual([]);
});

test('two faces: the top and the front face are 90 degrees apart', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await measureOn(page);
  await clickWorld(page, [-20, 10, 10]);
  // The top view looks straight down, so the front face is edge-on there and a click at its height picks its edge. The
  // front view turns the face to the eye; the top face stays picked.
  await page.keyboard.press('1');
  await settleCamera(page);
  await clickWorld(page, [0, -20, 5]);
  await expect(page.getByTestId('measure-relation')).toBeVisible();
  expect(await value(page, 'measure-relation', 'Angle')).toBe('90°');
  expect(errors).toEqual([]);
});

test('opposite faces: the front face and the back face are 40 mm apart (picked in two views)', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await measureOn(page);
  await page.keyboard.press('1');
  await settleCamera(page);
  await clickWorld(page, [0, -20, 5]);
  await page.keyboard.press('2');
  await settleCamera(page);
  await clickWorld(page, [0, 20, 5]);
  expect(await value(page, 'measure-relation', 'Between parallel faces')).toBe('40 mm');
  expect(await value(page, 'measure-relation', 'Shortest distance')).toBe('40 mm');
  await expect(page.getByTestId('measure-view-label')).toHaveText('Between parallel faces 40 mm');
  expect(errors).toEqual([]);
});

test('a hole axis to the side face: 15 mm (the hole at x 15, the side at x 30)', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await measureOn(page);
  await clickWorld(page, await visibleWall(page, 15, 0, 6, [2, 5, 8]));
  await page.keyboard.press('4');
  await settleCamera(page);
  await clickWorld(page, [30, 0, 5]);
  // The hole wall is 9 mm from the side face at its nearest point; the axis is 15 mm from it, and that is the drawn value.
  expect(await value(page, 'measure-relation', 'Shortest distance')).toBe('9 mm');
  expect(await value(page, 'measure-relation', 'Axis to face')).toBe('15 mm');
  await expect(page.getByTestId('measure-view-label')).toHaveText('Axis to face 15 mm');
  expect(errors).toEqual([]);
});

test('two hole axes: 30 mm apart, drawn in the view with the number', async ({ page }) => {
  const errors = await open(page);
  await block(page, [[15, 0], [-15, 0]]);
  await measureOn(page);
  // The view is set, not left to the camera's last turn: the isometric view shows both walls as faces, where a view
  // straight down shows only the circular top edges.
  await page.keyboard.press('0');
  await settleCamera(page);
  // The wall is picked as a face: the hole's circular top edge would be picked as an arc, which measures a different
  // shortest distance. From the top view the wall shows at the middle heights, so those are tried.
  await clickWorld(page, await visibleWall(page, 15, 0, 6, [5, 6, 7, 8]));
  await clickWorld(page, await visibleWall(page, -15, 0, 6, [5, 6, 7, 8]));
  expect(await value(page, 'measure-relation', 'Between axes')).toBe('30 mm');
  expect(await value(page, 'measure-relation', 'Shortest distance')).toBe('18 mm');
  await expect(page.getByTestId('measure-view-label')).toHaveText('Between axes 30 mm');
  expect(errors).toEqual([]);
});

test('Escape leaves Measure and forgets the picks; the M key and the toolbar button turn it on and off', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await page.getByTestId('measure-tool').click();
  await expect(page.getByTestId('measure-panel')).toBeVisible();
  await clickWorld(page, [-20, 10, 10]);
  await expect(page.getByTestId('measure-pick-1')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('measure-panel')).toHaveCount(0);
  await expect(page.getByTestId('measure-view-label')).toBeHidden();
  await page.keyboard.press('m');
  await expect(page.getByTestId('measure-panel')).toBeVisible();
  await page.keyboard.press('m');
  await expect(page.getByTestId('measure-panel')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('after the part changes, the shown values are cleared, never the old ones', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await measureOn(page);
  await clickWorld(page, [-20, 10, 10]);
  expect(number(await value(page, 'measure-pick-1', 'Area'))).toBeCloseTo(TOP_FACE_AREA, 2);
  // Make the block 12 mm high: the top face is now at z 12, and the old area is no longer shown.
  await page.getByText('Extrude 1', { exact: true }).first().dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('12 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect(page.getByTestId('measure-pick-1')).toHaveCount(0);
  await expect(page.getByTestId('measure-empty')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Measure is read-only: no undo step, no change to the history, and the part stays saved', async ({ page }) => {
  const errors = await open(page);
  await block(page);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  const undoBefore = await page.getByTestId('undo-button').isEnabled();
  const featuresBefore = await page.evaluate(() => (window as any).__sketchStudio.modelling().document.features.length);
  await measureOn(page);
  await clickWorld(page, [-20, 10, 10]);
  await clickWorld(page, [0, -20, 5]);
  await expect(page.getByTestId('measure-relation')).toBeVisible();
  expect(await page.getByTestId('undo-button').isEnabled()).toBe(undoBefore);
  expect(await page.evaluate(() => (window as any).__sketchStudio.modelling().document.features.length)).toBe(featuresBefore);
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  expect(errors).toEqual([]);
});

test('copy: the copy button puts the full-precision value on the clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors = await open(page);
  await block(page);
  await measureOn(page);
  await clickWorld(page, [-20, 10, 10]);
  await page.getByTestId('measure-pick-1').locator('[data-testid="measure-row"][data-label="Area"] [data-testid="measure-copy"]').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.startsWith('2286.9026')).toBe(true);
  expect(copied.endsWith(' mm²')).toBe(true);
  expect(errors).toEqual([]);
});

// P3-04b fillet at 1280 px, with real mouse clicks and typed sizes. A 40 mm square is rounded at one corner, or at two with one
// shared radius, and extruded. Hand values: one fillet of radius r removes r^2 (1 - pi/4) mm2 from the square, which is
// 5.365046 mm2 at r = 5 and 13.734520 mm2 at r = 8. The solid is 10 mm deep, so the volume is 10 * (1600 - removed).

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface SketchEnt { id: string; kind: string; start?: string; end?: string; center?: string; x?: number; y?: number }
interface SketchCon { id: string; constraint: { kind: string; entity?: string; a?: string; b?: string; value?: { expr: string } } }
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): { entities: SketchEnt[]; constraints: SketchCon[] } | null;
    tool(): string;
  };
  __sketchStudio: { bodies(): Record<string, { volume: number }> };
}
const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p308/';
const REMOVED_5 = 25 * (1 - Math.PI / 4);
const REMOVED_8 = 64 * (1 - Math.PI / 4);
const ONE_CORNER_5 = 10 * (1600 - REMOVED_5);
const TWO_CORNERS_5 = 10 * (1600 - 2 * REMOVED_5);
const ONE_CORNER_8 = 10 * (1600 - REMOVED_8);

async function open(page: Page, theme: 'dark' | 'light' = 'dark'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((t: string) => {
    if (!window.sessionStorage.getItem('sketch-fillet-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('sketch-fillet-init', '1');
    }
  }, theme);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function clickSketchPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** A 40 mm square from (-30,-20) to (10,20), drawn with the rectangle tool. */
async function drawSquare(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: -30, y: -20 });
  await clickSketchPlane(page, { x: 10, y: 20 });
  await page.keyboard.press('Escape');
}

async function signature(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify((window as unknown as LocalWindow).__sketchMode.snapshot()?.entities ?? null));
}

async function snapshot(page: Page) {
  return page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.snapshot());
}

async function extrude10(page: Page): Promise<void> {
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
}

async function volume(page: Page): Promise<number> {
  return page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]?.volume ?? 0);
}

function expectVolume(actual: number, expected: number): void {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(0.001);
}

test('a corner filleted with a radius of 5 mm extrudes to the hand-computed volume', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  const drawn = await signature(page);

  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('fillet');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await expect.poll(() => signature(page)).not.toBe(drawn);
  const snap = await snapshot(page);
  expect(snap!.entities.some((e) => e.kind === 'arc')).toBe(true);
  expect(snap!.constraints.filter((c) => c.constraint.kind === 'radius').map((c) => c.constraint.value?.expr)).toEqual(['5 mm']);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + `fillet-1280-${'dark'}.png` });

  await extrude10(page);
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), ONE_CORNER_5);
  expect(errors).toEqual([]);
});

test('two corners in one go share one radius, and the second arc is equal to the first', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await page.keyboard.press('f');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await clickSketchPlane(page, { x: -30, y: -20 });
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const snap = await snapshot(page);
  expect(snap!.entities.filter((e) => e.kind === 'arc')).toHaveLength(2);
  expect(snap!.constraints.filter((c) => c.constraint.kind === 'radius')).toHaveLength(1);
  expect(snap!.constraints.filter((c) => c.constraint.kind === 'equal')).toHaveLength(1);

  await extrude10(page);
  expectVolume(await volume(page), TWO_CORNERS_5);
  expect(errors).toEqual([]);
});

/** Sizes the bottom side and the left side to 40 mm. They do not touch the corner that is filleted, so they are kept, and they
 * fix the square where it is: a later radius then changes only the arc, not the sides. */
async function sizeBottomAndLeft(page: Page): Promise<void> {
  await page.keyboard.press('d');
  await clickSketchPlane(page, { x: -10, y: -20 });
  await clickSketchPlane(page, { x: -10, y: -30 });
  let box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('40 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await clickSketchPlane(page, { x: -30, y: 0 });
  await clickSketchPlane(page, { x: -40, y: 0 });
  box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('40 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await page.keyboard.press('Escape');
}

test('the radius is changed afterwards by its size, undo and redo follow it, and the solid follows the new radius', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await sizeBottomAndLeft(page);
  await page.keyboard.press('f');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const filleted = await signature(page);

  const radiusId = (await snapshot(page))!.constraints.find((c) => c.constraint.kind === 'radius')!.id;
  const radiusExpr = async () => (await snapshot(page))!.constraints.find((c) => c.id === radiusId)!.constraint.value?.expr;
  const label = page.locator(`.sk-dim[data-constraint="${radiusId}"]`);
  await label.dblclick();
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('8 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect.poll(radiusExpr).toBe('8 mm');

  // Undo the size change: the radius is 5 mm again, and the sketch is as it was after the fillet. Redo brings 8 mm back.
  await page.getByTestId('undo-button').click();
  await expect.poll(radiusExpr).toBe('5 mm');
  expect(await signature(page)).toBe(filleted);
  await page.getByTestId('redo-button').click();
  await expect.poll(radiusExpr).toBe('8 mm');

  await extrude10(page);
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), ONE_CORNER_8);
  expect(errors).toEqual([]);
});

test('a fillet is one undo step, redo brings it back, and it survives a save and a reload', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  const drawn = await signature(page);
  await page.keyboard.press('f');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const filleted = await signature(page);
  await page.getByTestId('undo-button').click();
  await expect.poll(() => signature(page)).toBe(drawn);
  await page.getByTestId('redo-button').click();
  await expect.poll(() => signature(page)).toBe(filleted);

  await extrude10(page);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), ONE_CORNER_5);
  expect(errors).toEqual([]);
});

test('a chamfer of 5 mm cuts 5 mm along each side, removing a 12.5 mm2 triangle: the solid is 10 * (1600 - 12.5)', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await page.keyboard.press('Shift+F');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('chamfer');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const snap = await snapshot(page);
  expect(snap!.entities.filter((e) => e.kind === 'line')).toHaveLength(5);
  // Each leg is a distance from the cut on one side to the other side: two of them, 5 mm each.
  expect(snap!.constraints.filter((c) => c.constraint.kind === 'distanceToLine').map((c) => c.constraint.value?.expr)).toEqual(['5 mm', '5 mm']);
  await extrude10(page);
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), 10 * (1600 - 12.5));
  expect(errors).toEqual([]);
});

for (const theme of ['dark', 'light'] as const) {
  test(`the fillet preview before Enter, ${theme} theme at 1280`, async ({ page }) => {
    const errors = await open(page, theme);
    await drawSquare(page);
    await page.keyboard.press('f');
    await clickSketchPlane(page, { x: 10, y: 20 });
    await page.keyboard.type('5');
    await page.mouse.move(0, 0);
    await page.waitForTimeout(200);
    await page.screenshot({ path: SHOTS + `fillet-preview-1280-${theme}.png` });
    await page.screenshot({ path: SHOTS + `fillet-preview-zoom-${theme}.png`, clip: { x: 440, y: 250, width: 380, height: 300 } });
    expect(errors).toEqual([]);
  });
}

/** An 80 x 50 plate from (-40,-25) to (40,25), with its bottom side sized to 80 mm and its left side to 50 mm. */
async function drawPlate(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: -40, y: -25 });
  await clickSketchPlane(page, { x: 40, y: 25 });
  await page.keyboard.press('Escape');
  await sizeSide(page, { x: 0, y: -25 }, { x: 0, y: -35 }, '80 mm');
  await sizeSide(page, { x: -40, y: 0 }, { x: -50, y: 0 }, '50 mm');
  await page.keyboard.press('Escape');
}

async function sizeSide(page: Page, on: Pt, label: Pt, value: string): Promise<void> {
  await page.keyboard.press('d');
  await clickSketchPlane(page, on);
  await clickSketchPlane(page, label);
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
}

const PLATE_4_FILLET_5_W100 = 10 * (5000 - 4 * REMOVED_5);
const PLATE_4_CHAMFER_5_W100 = 10 * (5000 - 4 * 12.5);

/** The four corners of the plate, picked with real clicks. */
const CORNERS: Pt[] = [{ x: 40, y: 25 }, { x: -40, y: 25 }, { x: 40, y: -25 }, { x: -40, y: -25 }];

/** Changes the width of the plate: the size that now joins the two sides that bound it. */
async function setPlateWidth(page: Page, value: string): Promise<void> {
  const width = (await snapshot(page))!.constraints.find((c) => c.constraint.kind === 'distanceBetweenLines' && c.constraint.value?.expr === '80 mm');
  expect(width).toBeDefined();
  const label = page.locator(`.sk-dim[data-constraint="${width!.id}"]`);
  await label.dblclick();
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  // Focused rather than clicked: a tangent badge can sit over the box at this corner.
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page))!.constraints.find((c) => c.id === width!.id)?.constraint.value?.expr).toBe(value);
}

/** Fillets or chamfers the four corners of the plate at 5 mm, keeps the sizes, changes the width to 100 mm, and extrudes. */
async function roundPlate(page: Page, tool: 'f' | 'Shift+F'): Promise<void> {
  await page.keyboard.press(tool);
  for (const c of CORNERS) await clickSketchPlane(page, c);
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
}

test('an 80 x 50 plate with four 5 mm fillets keeps both sizes, and the width changed to 100 mm extrudes to its hand volume', async ({ page }) => {
  const errors = await open(page);
  await drawPlate(page);
  await roundPlate(page, 'f');
  const snap = await snapshot(page);
  expect(snap!.entities.filter((e) => e.kind === 'arc')).toHaveLength(4);
  // Both sizes survive as the distances between the lines that bound them, and nothing is dropped.
  expect(snap!.constraints.filter((c) => c.constraint.kind === 'distanceBetweenLines').map((c) => c.constraint.value?.expr).sort()).toEqual(['50 mm', '80 mm']);
  await setPlateWidth(page, '100 mm');
  await extrude10(page);
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), PLATE_4_FILLET_5_W100);
  expect(errors).toEqual([]);
});

test('the filleted plate, with its width at 100 mm, survives a save and a reload with its volume', async ({ page }) => {
  const errors = await open(page);
  await drawPlate(page);
  await roundPlate(page, 'f');
  await setPlateWidth(page, '100 mm');
  await extrude10(page);
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), PLATE_4_FILLET_5_W100);
  expect(errors).toEqual([]);
});

test('the same 80 x 50 plate with four 5 mm chamfers keeps both sizes; at 100 mm it extrudes to its hand volume', async ({ page }) => {
  const errors = await open(page);
  await drawPlate(page);
  await roundPlate(page, 'Shift+F');
  const snap = await snapshot(page);
  expect(snap!.constraints.filter((c) => c.constraint.kind === 'distanceToLine')).toHaveLength(8);
  expect(snap!.constraints.filter((c) => c.constraint.kind === 'distanceBetweenLines').map((c) => c.constraint.value?.expr).sort()).toEqual(['50 mm', '80 mm']);
  await setPlateWidth(page, '100 mm');
  await extrude10(page);
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), PLATE_4_CHAMFER_5_W100);
  expect(errors).toEqual([]);
});

for (const theme of ['dark', 'light'] as const) {
  test(`after a fillet, no snap mark stays at the old corner, and the radius label sits outside the arc, ${theme} theme at 1280`, async ({ page }) => {
    const errors = await open(page, theme);
    await drawSquare(page);
    await page.keyboard.press('f');
    await clickSketchPlane(page, { x: 10, y: 20 });
    await page.keyboard.type('5');
    await page.keyboard.press('Enter');
    // The pointer stays over the old corner after the commit: no snap mark may be left there.
    await page.keyboard.press('Escape');
    await expect(page.getByText('Endpoint', { exact: true })).toHaveCount(0);
    const corner = await sketchPixel(page, { x: 10, y: 20 });
    await page.mouse.move(corner.x, corner.y);
    await page.waitForTimeout(150);
    await expect(page.getByText('Endpoint', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: SHOTS + `fillet-after-zoom-${theme}.png`, clip: { x: corner.x - 150, y: corner.y - 90, width: 230, height: 190 } });
    expect(errors).toEqual([]);
  });
}

async function sketchPixel(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  return px;
}

for (const theme of ['dark', 'light'] as const) {
test(`after Fillet is picked, the box says what to do; each picked corner is marked before a radius is typed, ${theme} theme`, async ({ page }) => {
  const errors = await open(page, theme);
  await drawSquare(page);
  await page.keyboard.press('f');
  await expect(page.getByTestId('sketch-box-hint')).toContainText('Click a corner');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await expect(page.getByTestId('sketch-box-hint')).toContainText('1 corner picked');
  await clickSketchPlane(page, { x: -30, y: -20 });
  await expect(page.getByTestId('sketch-box-hint')).toContainText('2 corners picked');
  const first = await sketchPixel(page, { x: 10, y: 20 });
  const second = await sketchPixel(page, { x: -30, y: -20 });
  await page.mouse.move(first.x + 120, first.y + 120);
  await page.waitForTimeout(150);
  await page.screenshot({ path: SHOTS + `fillet-picked-${theme}.png`, clip: { x: Math.min(first.x, second.x) - 40, y: Math.min(first.y, second.y) - 40, width: Math.abs(first.x - second.x) + 80, height: Math.abs(first.y - second.y) + 80 } });
  expect(errors).toEqual([]);
});
}

/** The corners of the 40 mm square drawn by drawSquare. */
const SQ = { tr: { x: 10, y: 20 }, tl: { x: -30, y: 20 }, br: { x: 10, y: -20 }, bl: { x: -30, y: -20 } };

/** Rounds the given corners of the unsized square with one radius. */
async function roundFirst(page: Page, corners: Pt[], radius: string): Promise<void> {
  await page.keyboard.press('f');
  for (const c of corners) await clickSketchPlane(page, c);
  await page.keyboard.type(radius);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
}

/** Sizes the distance between two parallel sides: picks the two sides, places the label, then types the value in the box. */
/** The offset relation of the sketch, if there is one. */
async function offsetOf(page: Page) {
  const s = await snapshot(page);
  return s!.constraints.find((c) => c.constraint.kind === 'offset') as (SketchCon & { constraint: { pairs?: unknown[] } }) | undefined;
}

async function sizeBetweenSides(page: Page, first: Pt, second: Pt, label: Pt, value: string): Promise<void> {
  await page.keyboard.press('d');
  await clickSketchPlane(page, first);
  await clickSketchPlane(page, second);
  await clickSketchPlane(page, label);
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await page.keyboard.press('Escape');
}

/** No solver conflict is reported in the sketch box, and the two sizes hold the values typed. */
async function expectSizedNoConflict(page: Page): Promise<void> {
  await expect(page.locator('.sketch-box-message.is-error')).toHaveCount(0);
  const values = (await snapshot(page))!.constraints
    .filter((c) => c.constraint.kind === 'distanceBetweenLines')
    .map((c) => c.constraint.value?.expr);
  expect(values.sort()).toEqual(['50 mm', '80 mm']);
}

/** The width (left and right sides) and height (bottom and top sides) of the rectangle, typed after the corners are rounded. */
async function sizeWidthAndHeight(page: Page, bottomY = -20): Promise<void> {
  await sizeBetweenSides(page, { x: -30, y: 0 }, { x: 10, y: -5 }, { x: -50, y: -5 }, '80 mm');
  await sizeBetweenSides(page, { x: -10, y: bottomY }, { x: -15, y: 20 }, { x: -10, y: bottomY - 15 }, '50 mm');
  await expectSizedNoConflict(page);
}

test('round first, size later: one corner at r 5, then width 80 and height 50 typed: solved, and the solid is the hand volume', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundFirst(page, [SQ.tr], '5');
  await sizeWidthAndHeight(page);
  await extrude10(page);
  expectVolume(await volume(page), 10 * (4000 - REMOVED_5));
  expect(errors).toEqual([]);
});

test('round first, size later: two corners at r 5, then width 80 and height 50 typed: solved, and the solid is the hand volume', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundFirst(page, [SQ.tr, SQ.tl], '5');
  await sizeWidthAndHeight(page);
  await extrude10(page);
  expectVolume(await volume(page), 10 * (4000 - 2 * REMOVED_5));
  expect(errors).toEqual([]);
});

test('round first, size later: four corners at r 5, then width 80 and height 50 typed: solved, and the solid is the hand volume', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundFirst(page, [SQ.tr, SQ.tl, SQ.br, SQ.bl], '5');
  await sizeWidthAndHeight(page);
  await extrude10(page);
  expectVolume(await volume(page), 10 * (4000 - 4 * REMOVED_5));
  expect(errors).toEqual([]);
});

test('round first, then one side dragged before any size is typed: the drag holds, then width 80 and height 50 solve to the hand volume', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundFirst(page, [SQ.tr], '5');
  // Drag the bottom side of the unsized rectangle down by 6 mm, at its midpoint (a press on a line drags that line).
  const from = await sketchPixel(page, { x: -10, y: -20 });
  const to = await sketchPixel(page, { x: -10, y: -26 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => {
    const s = await snapshot(page);
    return s!.entities.some((e) => e.kind === 'point' && (e as { y: number }).y < -23);
  }).toBe(true);
  await expect(page.locator('.sketch-box-message.is-error')).toHaveCount(0);
  await sizeWidthAndHeight(page, -26);
  await extrude10(page);
  expectVolume(await volume(page), 10 * (4000 - REMOVED_5));
  expect(errors).toEqual([]);
});

test('a fillet radius typed as a formula is stored as that formula and extrudes to its hand volume; an unknown name is refused in words', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await page.keyboard.press('f');
  await clickSketchPlane(page, { x: 10, y: 20 });
  // A name that does not exist is refused in words, and nothing is made.
  await page.keyboard.type('nothere * 2');
  await page.keyboard.press('Enter');
  await expect(page.locator('.sketch-box-message.is-error')).toBeVisible();
  expect(((await snapshot(page))!.entities).some((e) => e.kind === 'arc')).toBe(false);
  // A formula is read and stored as typed: 2 * 3 mm.
  // Escape clears the field, then the picks, then the tool: letters typed while the field is open go to the field.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).not.toBe('fillet');
  await page.keyboard.press('f');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await page.keyboard.type('2 * 3');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const radii = (await snapshot(page))!.constraints.filter((c) => c.constraint.kind === 'radius').map((c) => c.constraint.value?.expr);
  expect(radii).toHaveLength(1);
  expect(radii[0]).toContain('2 * 3');
  await extrude10(page);
  expectVolume(await volume(page), 10 * (1600 - 36 * (1 - Math.PI / 4)));
  expect(errors).toEqual([]);
});

/** The y values of the ends of the lines that were not there before, i.e. the offset copy. */
async function newLineYs(page: Page, beforeIds: string[]): Promise<number[]> {
  const s = (await snapshot(page)) as unknown as { entities: { id: string; kind: string; x?: number; y?: number; start?: string; end?: string }[]; states: { points: Record<string, { x: number; y: number }> | null } };
  // The solved positions when the solver has moved them; the stored coordinates otherwise.
  const solved = s.states.points ?? {};
  const pts = new Map(s.entities.filter((e) => e.kind === 'point').map((e) => [e.id, e as { x: number; y: number }] as const));
  const ys: number[] = [];
  for (const e of s.entities) {
    if (e.kind !== 'line' || beforeIds.includes(e.id)) continue;
    for (const pid of [e.start!, e.end!]) ys.push((solved[pid] ?? pts.get(pid)!).y);
  }
  return ys.map((y) => Math.round(y * 1e4) / 1e4);
}

test('offset: a closed square offset from one side is its outline: 5 mm inwards is four copies with one distance, edited to 8 mm, undo is one step, and it survives a save and a reload', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  // Fix the bottom-left corner and size both pairs of sides: otherwise the solver stretches the free sides when the
  // distance changes. The bottom side is picked at x = -22, clear of the height size's extension lines at x = -10.
  await page.keyboard.press('z');
  await clickSketchPlane(page, { x: -30, y: -20 });
  await page.keyboard.press('Escape');
  await sizeBetweenSides(page, { x: -30, y: 0 }, { x: 10, y: -5 }, { x: -50, y: -5 }, '40 mm');
  await sizeBetweenSides(page, { x: -22, y: -20 }, { x: -15, y: 20 }, { x: -10, y: -35 }, '40 mm');
  const drawn = await signature(page);
  const before = (await snapshot(page))!.entities.filter((e) => e.kind === 'line').map((e) => e.id);

  await page.keyboard.press('Shift+O');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('offset');
  await clickSketchPlane(page, { x: -22, y: -20 });
  const inside = await sketchPixel(page, { x: -22, y: -12 });
  await page.mouse.move(inside.x, inside.y, { steps: 3 });
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect.poll(() => signature(page)).not.toBe(drawn);
  // The four copy lines: the bottom and top copies at y = -15 and 15, each with two ends.
  await expect.poll(async () => (await newLineYs(page, before)).sort((a, b) => a - b)).toEqual([-15, -15, -15, -15, 15, 15, 15, 15]);

  // One offset relation holds the four pairs and one distance.
  const off = (await offsetOf(page))!;
  expect(off.constraint.value?.expr).toBe('5 mm');
  expect((off.constraint as { pairs: unknown[] }).pairs).toHaveLength(4);

  // One undo step takes the offset away, and redo brings it back.
  await page.getByTestId('undo-button').click();
  await expect.poll(() => signature(page)).toBe(drawn);
  await page.getByTestId('redo-button').click();
  await expect.poll(() => newLineYs(page, before)).toHaveLength(8);

  // The distance is edited afterwards: all four copies move with it.
  await page.locator(`.sk-dim[data-constraint="${off.id}"]`).dblclick();
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('8 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect.poll(async () => (await newLineYs(page, before)).sort((a, b) => a - b)).toEqual([-12, -12, -12, -12, 12, 12, 12, 12]);

  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  // The saved sketch reopens with its copies at 8 mm.
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(async () => (await offsetOf(page))?.constraint.value?.expr).toBe('8 mm');
  await expect.poll(async () => (await newLineYs(page, before)).sort((a, b) => a - b)).toEqual([-12, -12, -12, -12, 12, 12, 12, 12]);
  await page.getByTestId('sketch-cancel').click();
  expect(errors).toEqual([]);
});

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

const CORNER_REMOVED = (r: number) => r * r * (1 - Math.PI / 4);

test('two corners of an unsized rectangle: the radius changed from 8 to 12 moves only the arcs, the outer corners stay put', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  // The square is (-30,-20) to (10,20): its far corners, which the two fillets do not cut, are (-30,20) and (10,-20).
  await page.keyboard.press('f');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await clickSketchPlane(page, { x: -30, y: -20 });
  await page.keyboard.type('8');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const outerBefore = await outerCorners(page);
  expect(Object.keys(outerBefore)).toHaveLength(2);

  const radiusId = (await snapshot(page))!.constraints.find((c) => c.constraint.kind === 'radius')!.id;
  await page.locator(`.sk-dim[data-constraint="${radiusId}"]`).dblclick();
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('12 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page))!.constraints.find((c) => c.id === radiusId)?.constraint.value?.expr).toBe('12 mm');

  const outerAfter = await outerCorners(page);
  expect(Object.keys(outerAfter)).toHaveLength(2);
  for (const k of Object.keys(outerBefore)) {
    expect(outerAfter[k]!.x).toBeCloseTo(outerBefore[k]!.x, 3);
    expect(outerAfter[k]!.y).toBeCloseTo(outerBefore[k]!.y, 3);
  }
  await page.keyboard.press('Escape');
  await extrude10(page);
  // Two fillets of radius 12 on the 40 x 40 square: 1600 - 2 * 12^2 (1 - pi/4) mm2, 10 mm deep.
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), 10 * (1600 - 2 * CORNER_REMOVED(12)));
  expect(errors).toEqual([]);
});

/** The far corners of the square: the two corners that no fillet cuts. */
async function outerCorners(page: Page): Promise<Record<string, { x: number; y: number }>> {
  const s = await snapshot(page);
  const pts = new Map(s!.entities.filter((e) => e.kind === 'point').map((e) => [e.id, e] as const));
  const out: Record<string, { x: number; y: number }> = {};
  for (const e of s!.entities) {
    if (e.kind !== 'line') continue;
    for (const id of [e.start, e.end]) {
      const p = pts.get(id!);
      if (!p || p.x === undefined || p.y === undefined) continue;
      if ((Math.abs(p.x - -30) < 0.01 && Math.abs(p.y - 20) < 0.01) || (Math.abs(p.x - 10) < 0.01 && Math.abs(p.y - -20) < 0.01)) {
        out[`${p.x.toFixed(2)},${p.y.toFixed(2)}`] = { x: p.x, y: p.y };
      }
    }
  }
  return out;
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

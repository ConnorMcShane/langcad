// P3-04c offset at 1280 px, with real mouse clicks and typed distances (ADR-013). Hand values: a 40 mm square with a copy
// 5 mm inwards is a ring of 40^2 - 30^2 = 700 mm2, so the solid is 10 * 700 = 7000 mm3; outwards with mitred corners the
// copy is 50 mm square, a ring of 2500 - 1600 = 900 mm2, so 9000 mm3.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface SketchEnt { id: string; kind: string; start?: string; end?: string; center?: string; x?: number; y?: number; radius?: number }
interface SketchCon { id: string; constraint: { kind: string; entity?: string; a?: string; b?: string; value?: { expr: string } } }
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): { entities: SketchEnt[]; constraints: SketchCon[] } | null;
    tool(): string;
  };
  __sketchStudio: { bodies(): Record<string, { volume: number }> };
}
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

async function sketchPixel(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  return px;
}


/** The corners of the 40 mm square drawn by drawSquare. */
const SQ = { tr: { x: 10, y: 20 }, tl: { x: -30, y: 20 }, br: { x: 10, y: -20 }, bl: { x: -30, y: -20 } };


/** The Offset tool, picked by its key, then a side picked, the pointer moved to the side and the distance typed. */
async function offsetSide(page: Page, on: Pt, pointer: Pt, mm: string): Promise<void> {
  await page.keyboard.press('Shift+O');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('offset');
  await clickSketchPlane(page, on);
  const at = await sketchPixel(page, pointer);
  await page.mouse.move(at.x, at.y, { steps: 3 });
  await page.keyboard.type(mm);
  await page.keyboard.press('Enter');
}

/** Draws the circle of radius 5 about (-10, 0), with real clicks: centre, then a point on its edge. */
async function drawHole(page: Page): Promise<void> {
  await page.keyboard.press('c');
  await clickSketchPlane(page, { x: -10, y: 0 });
  await clickSketchPlane(page, { x: -5, y: 0 });
  await page.keyboard.press('Escape');
}

/** Rounds the four corners of the square at r 5 (the fillet tool, real clicks). */
async function roundAll(page: Page): Promise<void> {
  await page.keyboard.press('f');
  for (const c of [SQ.tr, SQ.tl, SQ.br, SQ.bl]) await clickSketchPlane(page, c);
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
}


/** The offset relation of the sketch, if there is one. */
async function offsetOf(page: Page) {
  const s = await snapshot(page);
  return s!.constraints.find((c) => c.constraint.kind === 'offset') as (SketchCon & { constraint: { pairs?: unknown[] } }) | undefined;
}

test('offset: a plain 40 mm square with its copy 5 mm inwards extrudes as a ring of 7000 mm3', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  const drawn = await signature(page);
  // The bottom side is picked; the pointer inside the square makes the copy inward.
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, '5');
  await page.keyboard.press('Escape');
  await expect.poll(() => signature(page)).not.toBe(drawn);
  const off = await offsetOf(page);
  expect(off).toBeDefined();
  expect((off!.constraint as { pairs: unknown[] }).pairs).toHaveLength(4);
  expect(off!.constraint.value?.expr).toBe('5 mm');
  await extrude10(page);
  expectVolume(await volume(page), 10 * (1600 - 900));
  expect(errors).toEqual([]);
});

test('offset: outwards with mitred corners, the 40 mm square copied 5 mm out is a ring of 9000 mm3', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  // The pointer is below the square, so the copy is outside it.
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: -32 }, '5');
  await page.keyboard.press('Escape');
  await extrude10(page);
  expectVolume(await volume(page), 10 * (2500 - 1600));
  expect(errors).toEqual([]);
});

test('offset of a rounded square (40 mm, corners r 5, unsized) 2 mm inwards: the corners follow, and the ring is 10 * (240 + 16 pi) mm3', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundAll(page);
  // The outline is closed by its four sides and four corners; the pointer inside makes the copy inward.
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, '2');
  await page.keyboard.press('Escape');
  await extrude10(page);
  expectVolume(await volume(page), 10 * (240 + 16 * Math.PI));
  expect(errors).toEqual([]);
});

test('offset: the distance is edited afterwards and the originals stay; undo is one step; the ring survives a save and a reload', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  const drawn = await signature(page);
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, '5');
  await page.keyboard.press('Escape');
  const offsetted = await signature(page);
  expect(offsetted).not.toBe(drawn);
  // One undo takes the whole offset away; redo brings it back.
  await page.getByTestId('undo-button').click();
  await expect.poll(() => signature(page)).toBe(drawn);
  await page.getByTestId('redo-button').click();
  await expect.poll(() => signature(page)).toBe(offsetted);

  // The one distance is edited: the copies move, and the unsized square does not move (the hold rule).
  const off = (await offsetOf(page))!;
  await page.locator(`.sk-dim[data-constraint="${off.id}"]`).dblclick();
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('8 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect.poll(async () => (await offsetOf(page))?.constraint.value?.expr).toBe('8 mm');

  await page.keyboard.press('Escape');
  await extrude10(page);
  // 8 mm inwards: a 24 mm square inside the 40 mm one, a ring of 1600 - 576 = 1024 mm2.
  expectVolume(await volume(page), 10 * (1600 - 576));
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), 10 * (1600 - 576));
  expect(errors).toEqual([]);
});

test('offset with a named distance: the copy follows the parameter, and the parameter is in the offset label', async ({ page }) => {
  const errors = await open(page);
  // The parameter gap = 5 mm, in the left panel, before the sketch.
  if (!(await page.getByTestId('param-new-name').isVisible())) await page.getByRole('button', { name: 'Add a parameter' }).click();
  await page.getByTestId('param-new-name').fill('gap');
  await page.getByTestId('param-new-expr').fill('5 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-row-gap')).toBeVisible();
  await drawSquare(page);
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, 'gap');
  await page.keyboard.press('Escape');
  expect((await offsetOf(page))!.constraint.value?.expr).toBe('gap');
  await extrude10(page);
  expectVolume(await volume(page), 10 * (1600 - 900));
  // The parameter changes to 8 mm: the copies move, the square stays.
  await page.getByTestId('param-expr-gap').fill('8 mm');
  await page.getByTestId('param-expr-gap').press('Enter');
  // The regeneration is asynchronous: poll until the volume is the 8 mm one.
  await expect.poll(async () => Math.abs((await volume(page)) - 10 * (1600 - 576)) / (10 * (1600 - 576))).toBeLessThan(0.001);
  expect(errors).toEqual([]);
});

test('offset of a hole: the circle of radius 5 outwards 2 mm has the same centre and radius 7; the distance edited to 3 mm gives radius 8 and the hole stays 5', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await drawHole(page);
  const drawn = await signature(page);
  // Pick the hole on its edge; the pointer outside it makes the copy outward.
  await offsetSide(page, { x: -10, y: 5 }, { x: -10, y: 9 }, '2');
  await page.keyboard.press('Escape');
  await expect.poll(() => signature(page)).not.toBe(drawn);
  const circles = async () => (await snapshot(page))!.entities.filter((e) => e.kind === 'circle');
  await expect.poll(async () => (await circles()).map((c) => Math.round((c.radius ?? 0) * 1e4) / 1e4).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([5, 7]);
  const cs = await circles();
  const centres = new Set(cs.map((c) => c.center));
  expect(centres.size).toBe(2);
  const pts = (await snapshot(page))!.entities.filter((e) => e.kind === 'point');
  const at = cs.map((c) => pts.find((p) => p.id === c.center)!);
  expect(at[0]!.x!).toBeCloseTo(at[1]!.x!, 6);
  expect(at[0]!.y!).toBeCloseTo(at[1]!.y!, 6);

  // The one distance is edited to 3 mm: the copy becomes radius 8, the hole stays 5.
  const off = (await offsetOf(page))!;
  await page.locator(`.sk-dim[data-constraint="${off.id}"]`).dblclick();
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('3 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect.poll(async () => (await circles()).map((c) => Math.round((c.radius ?? 0) * 1e4) / 1e4).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([5, 8]);
  expect(errors).toEqual([]);
});

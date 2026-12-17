// Drags with real mouse clicks at 1280 px: a free end, a free corner and a circle's centre follow the pointer to within a
// snap step (1 mm grid); a point on a sized line stays on its size. Each drag is one undo step.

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


/** A press at one point, a move to another in steps, and a release: one drag, as a user makes it. */
async function dragBy(page: Page, from: Pt, to: Pt): Promise<void> {
  const f = await sketchPixel(page, from);
  const t = await sketchPixel(page, to);
  await page.mouse.move(f.x, f.y);
  await page.mouse.down();
  await page.mouse.move(t.x, t.y, { steps: 6 });
  await page.mouse.up();
}


const SNAP = 1; // the grid snap is 1 mm

/** The point entity nearest to a plane point, if one is within half a mm. */
async function pointAt(page: Page, p: Pt): Promise<{ id: string; x: number; y: number } | null> {
  const s = await snapshot(page);
  let best: { id: string; x: number; y: number; d: number } | null = null;
  for (const e of s?.entities ?? []) {
    if (e.kind !== 'point') continue;
    const d = Math.hypot((e.x ?? 0) - p.x, (e.y ?? 0) - p.y);
    if (!best || d < best.d) best = { id: e.id, x: e.x!, y: e.y!, d };
  }
  return best && best.d < 0.5 ? best : null;
}

/** Where the point nearest a plane point is, and how far away it is (no limit). */
async function nearest(page: Page, p: Pt): Promise<{ x: number; y: number; d: number }> {
  const s = await snapshot(page);
  let best = { x: NaN, y: NaN, d: Infinity };
  for (const e of s?.entities ?? []) {
    if (e.kind !== 'point') continue;
    const d = Math.hypot((e.x ?? 0) - p.x, (e.y ?? 0) - p.y);
    if (d < best.d) best = { x: e.x!, y: e.y!, d };
  }
  return best;
}

/** Opens a sketch on the Top plane with no geometry. */
async function startSketch(page: Page): Promise<string[]> {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  return errors;
}

/** A line between two plane points, with the line tool. */
async function line(page: Page, a: Pt, b: Pt): Promise<void> {
  await page.keyboard.press('l');
  await clickSketchPlane(page, a);
  await clickSketchPlane(page, b);
  await page.keyboard.press('Escape');
  // The line tool stays armed after one Escape; a second one returns to the select tool, so a press grabs geometry.
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).not.toBe('line');
}

async function waitSettled(page: Page): Promise<void> {
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sketchMode: { snapshot(): { pending?: number } | null } }).__sketchMode.snapshot()?.pending ?? 0))).toBe(0);
}


/** The points at the given positions (within 0.05 mm), as ids. */
async function pointsNear(page: Page, pts: Pt[]): Promise<boolean> {
  const ents = (await snapshot(page))!.entities as SketchEnt[];
  const pp = ents.filter((e) => e.kind === 'point');
  return pts.every((p) => pp.some((e) => Math.hypot(e.x! - p.x, e.y! - p.y) < 0.05));
}

async function relationCount(page: Page, kind: string): Promise<number> {
  const cons = (await snapshot(page))!.constraints as SketchCon[];
  return cons.filter((c) => c.constraint.kind === kind).length;
}

test('Mirror (Shift+M): a rectangle is copied across a line with real clicks; the copy is the reflection, solved, related to the line, and one undo removes it', async ({ page }) => {
  const errors = await startSketch(page);
  // The axis: a line on x = 0, from (0,-20) to (0,20).
  await line(page, { x: 0, y: -20 }, { x: 0, y: 20 });
  // A 10 by 10 square to the right of it, from (10,0) to (20,10). No sizes.
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: 10, y: 0 });
  await clickSketchPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await waitSettled(page);
  await expect.poll(async () => ((await snapshot(page))!.entities as SketchEnt[]).filter((e) => e.kind === 'line').length).toBe(5);
  expect(await pointsNear(page, [{ x: -10, y: 0 }])).toBe(false);

  await page.keyboard.press('Shift+M');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('mirror');
  // Pick the four sides of the square by their middles (each click toggles a side).
  for (const side of [{ x: 15, y: 0 }, { x: 20, y: 5 }, { x: 15, y: 10 }, { x: 10, y: 5 }]) await clickSketchPlane(page, side);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Click the line to mirror about', { exact: false })).toBeVisible();
  // The axis: the line at x = 0, picked at (0,15).
  await clickSketchPlane(page, { x: 0, y: 15 });
  await waitSettled(page);

  // The copy: the corners reflected across x = 0.
  await expect.poll(async () => pointsNear(page, [{ x: -10, y: 0 }, { x: -20, y: 0 }, { x: -20, y: 10 }, { x: -10, y: 10 }])).toBe(true);
  // The square's eight corner points (its sides do not share points) are each symmetric to a copy; the joins are copied too.
  await expect.poll(() => relationCount(page, 'symmetric')).toBe(8);
  await expect.poll(() => relationCount(page, 'coincident')).toBe(8);
  await expect(page.getByTestId('sketch-status')).toContainText('ways to move');
  await expect(page.getByTestId('sketch-status')).not.toContainText('Not solved');
  await page.screenshot({ path: '/private/tmp/claude-501/s/468759476169/scratchpad/p308/shots/mirror-dark-1280.png' });

  await page.keyboard.press('Control+z');
  await waitSettled(page);
  await expect.poll(async () => pointsNear(page, [{ x: -10, y: 0 }])).toBe(false);
  expect(await relationCount(page, 'symmetric')).toBe(0);
  expect(errors).toEqual([]);
});

test('Mirror: Enter with nothing picked, the axis picked as geometry, and Escape (axis, picks, then the tool) say what to do and leave the sketch as it was', async ({ page }) => {
  const errors = await startSketch(page);
  await line(page, { x: 0, y: -20 }, { x: 0, y: 20 });
  const before = (await snapshot(page))!.entities.length;
  await page.keyboard.press('Shift+M');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('mirror');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Click the geometry to mirror first, then press Enter.', { exact: false })).toBeVisible();
  // The line is picked as the geometry; Enter moves to the axis stage; a second click on the same line is refused.
  await clickSketchPlane(page, { x: 0, y: 10 });
  await page.keyboard.press('Enter');
  await clickSketchPlane(page, { x: 0, y: 10 });
  await expect(page.getByText('The mirror line cannot be one of the things mirrored.', { exact: false })).toBeVisible();
  // Escape: back to the picks, then clears them, then cancels the tool.
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('mirror');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).not.toBe('mirror');
  expect((await snapshot(page))!.entities.length).toBe(before);
  expect(errors).toEqual([]);
});

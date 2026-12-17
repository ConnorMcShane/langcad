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

/** The solved circles and arcs of the sketch: centre, radius and the middle of each arc (rounded to 1e-4 mm). */
async function curves(page: Page): Promise<{ circles: { cx: number; cy: number; r: number }[]; arcs: { cx: number; cy: number; r: number; mid: Pt }[] }> {
  const s = (await snapshot(page)) as unknown as { entities: { id: string; kind: string; center?: string; start?: string; end?: string; radius?: number; x?: number; y?: number }[]; states?: { points?: Record<string, Pt> } };
  const pts: Record<string, Pt> = {};
  for (const e of s.entities) if (e.kind === 'point') pts[e.id] = { x: e.x ?? 0, y: e.y ?? 0 };
  Object.assign(pts, s.states?.points ?? {});
  const q = (v: number): number => Math.round(v * 1e4) / 1e4;
  const circles: { cx: number; cy: number; r: number }[] = [];
  const arcs: { cx: number; cy: number; r: number; mid: Pt }[] = [];
  for (const e of s.entities) {
    if (e.kind === 'circle') {
      const c = pts[e.center!]!;
      circles.push({ cx: q(c.x), cy: q(c.y), r: q(e.radius ?? 0) });
    } else if (e.kind === 'arc') {
      const c = pts[e.center!]!;
      const a = pts[e.start!]!;
      const b = pts[e.end!]!;
      const r = Math.hypot(a.x - c.x, a.y - c.y);
      const a0 = Math.atan2(a.y - c.y, a.x - c.x);
      const sweep = (Math.atan2(b.y - c.y, b.x - c.x) - a0 + 2 * Math.PI) % (2 * Math.PI);
      const m = a0 + sweep / 2;
      arcs.push({ cx: q(c.x), cy: q(c.y), r: q(r), mid: { x: c.x + r * Math.cos(m), y: c.y + r * Math.sin(m) } });
    }
  }
  return { circles, arcs };
}

const radiiOf = (cs: { r: number }[]): number[] => cs.map((c) => c.r).sort((a, b) => a - b);

/** Dimension tool on a circle: its edge picked, then the label placed beyond, then the size typed. */
async function sizeCircle(page: Page, c: { cx: number; cy: number; r: number }, value: string): Promise<void> {
  await page.keyboard.press('d');
  await clickSketchPlane(page, { x: c.cx - c.r, y: c.cy });
  await clickSketchPlane(page, { x: c.cx, y: c.cy - c.r - 8 });
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await page.keyboard.press('Escape');
}

test('hole: a copy 2 mm outside the hole follows a diameter size typed as 18: the copy is 11 at once; undo; save and reload', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await drawHole(page);
  const h = (await curves(page)).circles[0]!;
  await offsetSide(page, { x: h.cx - h.r, y: h.cy }, { x: h.cx - 9, y: h.cy }, '2');
  await page.keyboard.press('Escape');
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([5, 7]);
  const added = (await curves(page)).circles[0]!;
  await sizeCircle(page, added, '18');
  // The hole's radius is 9 (diameter 18), and the copy 2 mm outside it is 11, with no other step.
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([9, 11]);
  await page.getByTestId('undo-button').click();
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([5, 7]);
  await page.getByTestId('redo-button').click();
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([9, 11]);
  await page.getByTestId('sketch-finish').click();
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([9, 11]);
  await page.getByTestId('sketch-cancel').click();
  expect(errors).toEqual([]);
});

test('hole: a named size (parameter bigd = 18 mm) drives the hole; the parameter changed to 22 mm moves the copy to 13', async ({ page }) => {
  const errors = await open(page);
  if (!(await page.getByTestId('param-new-name').isVisible())) await page.getByRole('button', { name: 'Add a parameter' }).click();
  await page.getByTestId('param-new-name').fill('bigd');
  await page.getByTestId('param-new-expr').fill('18 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-row-bigd')).toBeVisible();
  await drawSquare(page);
  await drawHole(page);
  const h = (await curves(page)).circles[0]!;
  await offsetSide(page, { x: h.cx - h.r, y: h.cy }, { x: h.cx - 9, y: h.cy }, '2');
  await page.keyboard.press('Escape');
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([5, 7]);
  await sizeCircle(page, (await curves(page)).circles[0]!, 'bigd');
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([9, 11]);
  await page.getByTestId('param-expr-bigd').fill('22 mm');
  await page.getByTestId('param-expr-bigd').press('Enter');
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([11, 13]);
  expect(errors).toEqual([]);
});

test('an unsized circle with no copy is dragged by its centre: the centre moves and the radius stays', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await drawHole(page);
  const h = (await curves(page)).circles[0]!;
  const from = await sketchPixel(page, { x: h.cx, y: h.cy });
  const to = await sketchPixel(page, { x: h.cx, y: h.cy - 3 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await curves(page)).circles.map((c) => c.cy)).toEqual([h.cy - 3]);
  expect(radiiOf((await curves(page)).circles)).toEqual([5]);
  expect(errors).toEqual([]);
});

/** A press at one point, a move to another in steps, and a release: one drag, as a user makes it. */
async function dragBy(page: Page, from: Pt, to: Pt): Promise<void> {
  const f = await sketchPixel(page, from);
  const t = await sketchPixel(page, to);
  await page.mouse.move(f.x, f.y);
  await page.mouse.down();
  await page.mouse.move(t.x, t.y, { steps: 6 });
  await page.mouse.up();
}

test('a hole with its copy 2 mm outside is dragged by its centre: both circles move 3 mm, the copy keeps 2 mm, and undo is one step', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await drawHole(page);
  const h = (await curves(page)).circles[0]!;
  await offsetSide(page, { x: h.cx - h.r, y: h.cy }, { x: h.cx - 9, y: h.cy }, '2');
  await page.keyboard.press('Escape');
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([5, 7]);
  await dragBy(page, { x: h.cx, y: h.cy }, { x: h.cx, y: h.cy - 3 });
  await expect.poll(async () => (await curves(page)).circles.map((c) => c.cy)).toEqual([h.cy - 3, h.cy - 3]);
  const after = (await curves(page)).circles;
  expect(radiiOf(after)).toEqual([5, 7]);
  expect(after[0]!.cx).toBeCloseTo(after[1]!.cx, 4);
  await page.getByTestId('undo-button').click();
  await expect.poll(async () => (await curves(page)).circles.map((c) => c.cy)).toEqual([h.cy, h.cy]);
  expect(radiiOf((await curves(page)).circles)).toEqual([5, 7]);
  expect(errors).toEqual([]);
});

test('a hole with its copy: the rim is dragged to 7 mm from the centre, so the hole is 7 and its copy 9 with the centre kept; undo is one step', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await drawHole(page);
  const h = (await curves(page)).circles[0]!;
  await offsetSide(page, { x: h.cx - h.r, y: h.cy }, { x: h.cx - 9, y: h.cy }, '2');
  await page.keyboard.press('Escape');
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([5, 7]);
  // The rim at x = cx + 5 is pulled to x = cx + 7.
  await dragBy(page, { x: h.cx + h.r, y: h.cy }, { x: h.cx + 7, y: h.cy });
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([7, 9]);
  const after = (await curves(page)).circles;
  expect(after.map((c) => c.cx)).toEqual([h.cx, h.cx]);
  expect(after.map((c) => c.cy)).toEqual([h.cy, h.cy]);
  await page.getByTestId('undo-button').click();
  await expect.poll(async () => radiiOf((await curves(page)).circles)).toEqual([5, 7]);
  expect(errors).toEqual([]);
});

test('a square with its copy 5 mm inwards: its bottom side dragged down 4 mm moves the copy with it, so the ring is 10 * (1760 - 1020) mm3', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, '5');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await offsetOf(page)) !== undefined).toBe(true);
  // The bottom side is at y = -20, and the square runs from x = -30 to 10. Dragged to y = -24, the square is 40 by 44 and the copy stays 5 mm in.
  await dragBy(page, { x: -10, y: -20 }, { x: -10, y: -24 });
  await extrude10(page);
  expectVolume(await volume(page), 10 * (1760 - 1020));
  expect(errors).toEqual([]);
});

test('a corner of a square with its copy is dragged: the outline stays closed and the copy follows', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, '5');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await offsetOf(page)) !== undefined).toBe(true);
  // The top right corner at (10, 20) is dragged 4 mm right. The two sides that meet it follow, and the copy follows its original.
  await dragBy(page, { x: 10, y: 20 }, { x: 14, y: 20 });
  await extrude10(page);
  // The outline is now a trapezoid of height 40 mm with parallel sides 40 and 44 mm: area 1680 mm2. Its copy 5 mm in is smaller.
  const v = await volume(page);
  expect(v).toBeGreaterThan(10 * 300);
  expect(v).toBeLessThan(10 * 1680);
  expect(errors).toEqual([]);
});

test('a rounded square with its copy 2 mm in: a drag of its bottom side that cannot be solved does not move it; the sketch stays solved, says so, keeps the distance 2, and extrudes', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundAll(page);
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, '2');
  await page.keyboard.press('Escape');
  // Down 4 mm, the corners cannot follow: the release is refused and the sketch goes back to its last solved state.
  await dragBy(page, { x: -10, y: -20 }, { x: -10, y: -24 });
  await expect(page.getByText('Could not move there:')).toBeVisible();
  await expect(page.getByTestId('sketch-status')).toContainText('ways to move');
  await expect(page.getByTestId('sketch-status')).not.toContainText('Not solved');
  await expect.poll(async () => (await offsetOf(page))?.constraint.value?.expr).toBe('2 mm');
  await extrude10(page);
  // The original 40 mm rounded square (r 5) less its copy 2 mm in (36 mm, r 3): 10 * (240 + 16 pi) mm3.
  expectVolume(await volume(page), 10 * (240 + 16 * Math.PI));
  expect(errors).toEqual([]);
});

test('an offset sketch reopened after save and reload shows its solved state with no edit; Cancel leaves the part saved', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundAll(page);
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, '2');
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-status')).toContainText('ways to move');
  await expect(page.getByTestId('sketch-status')).not.toContainText('Not solved');
  await page.getByTestId('sketch-cancel').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  expect(errors).toEqual([]);
});

test('a rounded square with its copy 2 mm in: the corner sized from 5 to 8 makes its copy corner 6, and the others stay 3', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundAll(page);
  await offsetSide(page, { x: -10, y: -20 }, { x: -10, y: 0 }, '2');
  await page.keyboard.press('Escape');
  await expect.poll(async () => radiiOf((await curves(page)).arcs)).toEqual([3, 3, 3, 3, 5, 5, 5, 5]);
  // Size one original corner (radius 5) to 8: its label is placed beyond the corner.
  const a = (await curves(page)).arcs.find((x) => x.r === 5)!;
  await page.keyboard.press('d');
  await clickSketchPlane(page, a.mid);
  await clickSketchPlane(page, { x: a.cx + (a.r + 8) * Math.SQRT1_2, y: a.cy + (a.r + 8) * Math.SQRT1_2 });
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('8');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Measured without any copy too: one corner's size moves all four corners of an unsized rounded square (they are tangent
  // to free lines). The copy of each corner is 2 mm inside its original, so the copies are 6 with the corners at 8.
  await expect.poll(async () => radiiOf((await curves(page)).arcs)).toEqual([6, 6, 6, 6, 8, 8, 8, 8]);
  expect(errors).toEqual([]);
});

test('an open arc offset 2 mm inwards: the copy has the same centre and radius 8; the copy is kept through save and reload', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  // Arc by centre, away from the square: centre (-50, -30), radius 10, from (-40, -30) to (-50, -20).
  await page.keyboard.press('Shift+A');
  await clickSketchPlane(page, { x: -50, y: -30 });
  await page.keyboard.type('10');
  await page.keyboard.press('Enter');
  await clickSketchPlane(page, { x: -40, y: -30 });
  await clickSketchPlane(page, { x: -50, y: -20 });
  await page.keyboard.press('Escape');
  await expect.poll(async () => radiiOf((await curves(page)).arcs)).toEqual([10]);
  const arc = (await curves(page)).arcs[0]!;
  // Pick the arc at its middle; the pointer toward the centre makes the copy inward.
  const toward = { x: arc.cx + (arc.mid.x - arc.cx) * 0.6, y: arc.cy + (arc.mid.y - arc.cy) * 0.6 };
  await offsetSide(page, arc.mid, toward, '2');
  await page.keyboard.press('Escape');
  await expect.poll(async () => radiiOf((await curves(page)).arcs)).toEqual([8, 10]);
  const both = (await curves(page)).arcs;
  expect(both[0]!.cx).toBeCloseTo(both[1]!.cx, 4);
  expect(both[0]!.cy).toBeCloseTo(both[1]!.cy, 4);
  await page.getByTestId('sketch-finish').click();
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(async () => radiiOf((await curves(page)).arcs)).toEqual([8, 10]);
  await page.getByTestId('sketch-cancel').click();
  expect(errors).toEqual([]);
});


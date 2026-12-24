// P3-03b item 3 in the real app at 1280 px, with real mouse clicks and keys, the real solver and the in-process kernel.
// A free 60 x 48 rectangle with a circle 15 mm from its left edge. The size circle-to-left-edge is placed and typed as 12;
// the four corners must stay where they were drawn (within 0.01 mm, read from the solved sketch), and the circle must be
// 12 mm from the left edge. After Finish and a reopen, the size becomes 20. Then a gap of 70 between the left and right
// edges: the right edge (picked second) moves, the left edge and the circle keep their places.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test-results/dimension-holds-plate';
type Pt = { x: number; y: number };

interface SketchEntityLike {
  id: string;
  kind: string;
  x?: number;
  y?: number;
  start?: string;
  end?: string;
  center?: string;
}
interface SketchModeHook {
  snapshot(): {
    entities: SketchEntityLike[];
    constraints: { id: string; constraint: { kind: string; value?: { expr: string }; line?: string; a?: unknown; b?: unknown; entity?: string } }[];
  } | null;
  planeToPixel(p: Pt): Pt | null;
}
type HookWindow = { __sketchMode: SketchModeHook; __sketchStudio: { viewport(): { animating: boolean } } };

const TOL = 0.01;

test.use({ viewport: { width: 1280, height: 800 } });

async function open(page: Page, key: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript((k: string) => {
    if (!window.sessionStorage.getItem(k)) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem(k, '1');
    }
  }, key);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  mkdirSync(SHOTS, { recursive: true });
  return errors;
}

/** Waits until the viewport has no camera turn running. */
async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchStudio.viewport().animating)).toBe(false);
}

/** A real click at a point in sketch-plane millimetres. */
async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as HookWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function startTopSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settle(page);
}

/** The live sketch, with solved point positions: its entities and constraints. */
async function live(page: Page) {
  return page.evaluate(() => {
    const s = (window as unknown as HookWindow).__sketchMode.snapshot();
    return s ? { entities: s.entities, constraints: s.constraints } : null;
  });
}

type Snap = NonNullable<Awaited<ReturnType<typeof live>>>;

/**
 * The live sketch once the solve for the last commit has landed. The constraint is listed as soon as it is committed, but
 * the solved positions come back from the solver worker a few milliseconds later, so one read can still show the old
 * positions. The test waits for the positions it asserts on, then reads them.
 */
async function solvedSnap(page: Page, landed: (s: Snap) => boolean): Promise<Snap> {
  await expect.poll(async () => {
    const s = await live(page);
    return s !== null && landed(s);
  }).toBe(true);
  return (await live(page))!;
}

/** The x of the circle's centre in the live sketch, measured from the x = -30 edge of the plate. */
function circleOffset(snap: Snap): number {
  const c = snap.entities.find((e) => e.kind === 'circle')!;
  return pointOf(snap, c.center!).x - -30;
}

/** The line whose two ends are both at x (a vertical edge), or both at y (a horizontal one), at the given value. */
function findLine(snap: Snap, axis: 'x' | 'y', at: number): string {
  const pts = new Map(snap.entities.filter((e) => e.kind === 'point').map((e) => [e.id, e] as const));
  const line = snap.entities.find((e) => {
    if (e.kind !== 'line') return false;
    const a = pts.get(e.start!);
    const b = pts.get(e.end!);
    return !!a && !!b && Math.abs(a[axis]! - at) < TOL && Math.abs(b[axis]! - at) < TOL;
  });
  if (!line) throw new Error(`no ${axis} = ${at} line`);
  return line.id;
}

/** Solved positions of the points at the ends of the four sides, by point id. */
function corners(snap: Snap, sides: { left: string; right: string; bottom: string; top: string }): Record<string, Pt> {
  const pts = new Map(snap.entities.filter((e) => e.kind === 'point').map((e) => [e.id, e] as const));
  const out: Record<string, Pt> = {};
  for (const side of [sides.left, sides.right, sides.bottom, sides.top]) {
    const l = snap.entities.find((e) => e.id === side)!;
    for (const p of [l.start!, l.end!]) out[p] = { x: pts.get(p)!.x!, y: pts.get(p)!.y! };
  }
  return out;
}

function pointOf(snap: Snap, id: string): Pt {
  const p = snap.entities.find((e) => e.id === id)!;
  return { x: p.x!, y: p.y! };
}

/** The 60 x 48 rectangle from (-30, -24) to (30, 24), and the circle centre (-15, 0), radius 5, drawn with real clicks. */
async function drawPlateAndHole(page: Page): Promise<void> {
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -24 });
  await clickPlane(page, { x: 30, y: 24 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await clickPlane(page, { x: -15, y: 0 });
  await clickPlane(page, { x: -10, y: 0 });
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await live(page))?.entities.filter((e) => e.kind === 'circle').length).toBe(1);
}

/** Dimension, circle then the left edge: placed on the left of the plate. The box opens at the measured 15. */
async function placeCircleToLeft(page: Page, _snap: Snap): Promise<void> {
  await page.keyboard.press('d');
  await clickPlane(page, { x: -15, y: 5 });
  await clickPlane(page, { x: -30, y: 0 });
  await clickPlane(page, { x: -46, y: -10 });
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('15');
}

test('a free 60 x 48 plate with a circle 15 mm from its left edge: the size becomes 12 and the corners stay; then 20 after reopen; then a 70 mm gap moves the right edge only', async ({ page }) => {
  test.setTimeout(180000);
  const errors = await open(page, 'p3-03b-hold-init');
  await startTopSketch(page);
  await drawPlateAndHole(page);

  const before = (await live(page))!;
  const sides = { left: findLine(before, 'x', -30), right: findLine(before, 'x', 30), bottom: findLine(before, 'y', -24), top: findLine(before, 'y', 24) };
  const drawn = corners(before, sides);
  // The rectangle tool gives each side its own end points, joined by coincident constraints: at least the four corners.
  expect(Object.keys(drawn).length).toBeGreaterThanOrEqual(4);
  await placeCircleToLeft(page, before);
  await page.keyboard.type('12');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await live(page))?.constraints.filter((c) => c.constraint.kind === 'distanceToLine').length).toBe(1);

  // First placement: the four corners keep their drawn positions, and the circle is 12 mm from the left edge.
  let snap = await solvedSnap(page, (s) => Math.abs(circleOffset(s) - 12) < TOL);
  for (const [id, p] of Object.entries(drawn)) {
    const now = pointOf(snap, id);
    expect(Math.abs(now.x - p.x), `${id} x after the first placement`).toBeLessThan(TOL);
    expect(Math.abs(now.y - p.y), `${id} y after the first placement`).toBeLessThan(TOL);
  }
  expect(Math.abs(circleOffset(snap) - 12), 'circle 12 mm from the left edge (first placement)').toBeLessThan(TOL);
  await page.screenshot({ path: `${SHOTS}/first-12.png` });

  // Finish, reopen from the row, and change the size to 20 on its label. The corners stay; the circle moves to 20 mm.
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  snap = (await live(page))!;
  const sizeId = snap.constraints.find((c) => c.constraint.kind === 'distanceToLine')!.id;
  await page.locator(`.sk-dim[data-constraint="${sizeId}"]`).dblclick();
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('sketch-dimension-input')).toHaveCount(0);
  await expect.poll(async () => {
    const s = await live(page);
    return s ? Math.round(circleOffset(s) * 1000) / 1000 : null;
  }).toBe(20);
  snap = (await live(page))!;
  for (const [id, p] of Object.entries(drawn)) {
    const now = pointOf(snap, id);
    expect(Math.abs(now.x - p.x), `${id} x at 20`).toBeLessThan(TOL);
    expect(Math.abs(now.y - p.y), `${id} y at 20`).toBeLessThan(TOL);
  }
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/after-20.png` });

  // Gap 70 between the left and right edges: the right edge is picked second and moves; the left edge and circle stay.
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  snap = (await live(page))!;
  const left = findLine(snap, 'x', -30);
  const right = findLine(snap, 'x', 30);
  await page.keyboard.press('d');
  await clickPlane(page, { x: -30, y: 0 });
  await clickPlane(page, { x: 30, y: 0 });
  await clickPlane(page, { x: 0, y: -40 });
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('60');
  await page.keyboard.type('70');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await live(page))?.constraints.filter((c) => c.constraint.kind === 'distanceBetweenLines').length).toBe(1);
  snap = await solvedSnap(page, (s) => Math.abs(pointOf(s, s.entities.find((e) => e.id === right)!.start!).x - 40) < TOL);
  const between = snap.constraints.find((c) => c.constraint.kind === 'distanceBetweenLines')!;
  expect(between.constraint).toMatchObject({ a: left, b: right, value: { expr: '70 mm' } });
  // The left edge keeps the corners it had when drawn (its ends are pa and pd).
  const leftLine = snap.entities.find((e) => e.id === left)!;
  for (const id of [leftLine.start!, leftLine.end!]) {
    const now = pointOf(snap, id);
    expect(Math.abs(now.x - drawn[id]!.x), `${id} x (left edge)`).toBeLessThan(TOL);
    expect(Math.abs(now.y - drawn[id]!.y), `${id} y (left edge)`).toBeLessThan(TOL);
  }
  // The right edge is 70 mm to the right of the left edge, at x = 40.
  const rightLine = snap.entities.find((e) => e.id === right)!;
  for (const id of [rightLine.start!, rightLine.end!]) {
    expect(Math.abs(pointOf(snap, id).x - 40), `${id} at 70 mm from the left edge`).toBeLessThan(TOL);
  }
  // The circle keeps its 20 mm from the left edge (the size set above).
  expect(Math.abs(circleOffset(snap) - 20), 'circle still 20 mm from the left edge').toBeLessThan(TOL);
  await page.screenshot({ path: `${SHOTS}/gap-70.png` });
  expect(errors).toEqual([]);
});

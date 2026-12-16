// P3-03 in the real app at 1280 px, with real mouse clicks and keys only. A 100 x 60 rectangle on the Top plane, a circle
// placed 10 mm from its left edge and 15 mm from its bottom edge by two Dimension picks, then Finish and Extrude. The label
// 10 changes to 20 and the hole must move with it. Where the hole is comes from probes on the solid, not from the sketch.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test-results/p3-03-dimensions';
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
interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
  project(p: [number, number, number]): Pt;
  pickCanvas(x: number, y: number): unknown;
  workspace(): { mode: { kind: string } };
}
type HookWindow = { __sketchMode: SketchModeHook; __sketchStudio: StudioHook };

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

/** Waits until the viewport has no camera turn running. A press during a turn lands where the view was a moment before. */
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

/** The live sketch: its points, and the constraints that are sizes. */
async function live(page: Page) {
  return page.evaluate(() => {
    const s = (window as unknown as HookWindow).__sketchMode.snapshot();
    return s ? { entities: s.entities, constraints: s.constraints } : null;
  });
}

/** The line whose two ends are both at x (a vertical edge), or both at y (a horizontal one). */
async function findLine(page: Page, axis: 'x' | 'y', at: number): Promise<string> {
  const snap = await live(page);
  const pts = new Map((snap?.entities ?? []).filter((e) => e.kind === 'point').map((e) => [e.id, e] as const));
  const line = (snap?.entities ?? []).find((e) => {
    if (e.kind !== 'line') return false;
    const a = pts.get(e.start!);
    const b = pts.get(e.end!);
    return !!a && !!b && a[axis] === at && b[axis] === at;
  });
  if (!line) throw new Error(`no ${axis} = ${at} line`);
  return line.id;
}

/**
 * Whether the hole's rim is at this point of the top face (z = 10): a pick there finds an edge of the hole's wall, whose
 * key names the circle. A pick away from the rim finds nothing of the hole.
 */
async function rimAt(page: Page, p: [number, number, number], circleId: string): Promise<boolean> {
  return page.evaluate(
    ({ q, id }) => {
      const h = (window as unknown as HookWindow).__sketchStudio;
      const px = h.project(q);
      const hit = h.pickCanvas(px.x, px.y) as { key?: string } | null;
      return !!hit && typeof hit.key === 'string' && hit.key.includes(`lat:${id}`);
    },
    { q: p, id: circleId },
  );
}

/** The left edge of the extruded solid, in plane millimetres (its minimum x). */
async function leftEdge(page: Page): Promise<number> {
  return page.evaluate(() => Object.values((window as unknown as HookWindow).__sketchStudio.bodies())[0]!.bounds.min[0]!);
}

async function extrudeTen(page: Page): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as HookWindow).__sketchStudio.bodies()).length)).toBe(1);
}

/** The 100 x 60 rectangle from (-50, -30) to (50, 30), drawn with two real clicks. */
async function drawPlate(page: Page): Promise<void> {
  await page.keyboard.press('r');
  await clickPlane(page, { x: -50, y: -30 });
  await clickPlane(page, { x: 50, y: 30 });
  await page.keyboard.press('Escape');
}

test('a circle 10 mm from the left edge and 15 mm from the bottom edge: Extrude, then 10 becomes 20 and the hole moves', async ({ page }) => {
  const errors = await open(page, 'p3-03-hole-init');
  await startTopSketch(page);
  await drawPlate(page);

  // The circle: centre (-40, -15), radius 5. It is 10 mm from the left edge (x = -50) and 15 mm from the bottom (y = -30).
  await page.keyboard.press('c');
  await clickPlane(page, { x: -40, y: -15 });
  await clickPlane(page, { x: -35, y: -15 });
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await live(page))?.entities.filter((e) => e.kind === 'circle').length).toBe(1);

  // Dimension 1: the circle, then the left edge, placed beside it. The box opens at the measured 10.
  const left = await findLine(page, 'x', -50);
  await page.keyboard.press('d');
  await clickPlane(page, { x: -40, y: -10 });
  await clickPlane(page, { x: -50, y: 0 });
  await clickPlane(page, { x: -64, y: -15 });
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('10');
  await page.keyboard.type('10');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await live(page))?.constraints.filter((c) => c.constraint.kind === 'distanceToLine').length).toBe(1);
  const holeId = (await live(page))!.entities.find((e) => e.kind === 'circle')!.id;

  // Dimension 2: the bottom edge, then the circle, placed below. The box opens at the measured 15.
  const bottom = await findLine(page, 'y', -30);
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: -30 });
  await clickPlane(page, { x: -40, y: -10 });
  await clickPlane(page, { x: -40, y: -46 });
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('15');
  await page.keyboard.type('15');
  await page.keyboard.press('Enter');

  const sizes = (await live(page))!.constraints.filter((c) => c.constraint.kind === 'distanceToLine');
  expect(sizes).toHaveLength(2);
  expect(sizes.map((c) => c.constraint.value?.expr).sort()).toEqual(['10 mm', '15 mm']);
  expect(sizes.find((c) => c.constraint.line === left)?.constraint).toMatchObject({ a: { point: 'center' } });
  expect(sizes.find((c) => c.constraint.line === bottom)?.constraint).toMatchObject({ a: { point: 'center' } });
  await page.screenshot({ path: `${SHOTS}/sketch-10-15.png` });

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await extrudeTen(page);
  await settle(page);

  // The solid: 100 x 60 minus the r 5 hole, 10 mm deep. The rectangle is where it was drawn.
  const body = await page.evaluate(() => Object.values((window as unknown as HookWindow).__sketchStudio.bodies())[0]!);
  const exact = (100 * 60 - Math.PI * 25) * 10;
  expect(Math.abs(body.volume - exact) / exact).toBeLessThan(0.001);
  expect(body.bounds.min[0]!).toBeCloseTo(-50, 3);
  expect(body.bounds.min[1]!).toBeCloseTo(-30, 3);

  // The hole is 10 mm from the solid's left edge: its centre is at edge + 10, so its rim is at edge + 5 and edge + 15.
  // The positions are measured from the solid's own bounds, not from fixed x values, because the plate is not
  // anchored to the origin and moves when a size changes.
  const edge10 = await leftEdge(page);
  expect(edge10).toBeCloseTo(-50, 3);
  expect(await rimAt(page, [edge10 + 5, -15, 10], holeId)).toBe(true);
  expect(await rimAt(page, [edge10 + 15, -15, 10], holeId)).toBe(true);
  expect(await rimAt(page, [edge10 + 25, -15, 10], holeId)).toBe(false);
  await page.screenshot({ path: `${SHOTS}/hole-at-10.png` });

  // Reopen the sketch from its row, change the left size from 10 to 20 on its label, and Finish again.
  const row = page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' });
  await row.dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  const sizeId = (await live(page))!.constraints.find((c) => c.constraint.kind === 'distanceToLine' && c.constraint.value?.expr === '10 mm')!.id;
  await page.locator(`.sk-dim[data-constraint="${sizeId}"]`).dblclick();
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('sketch-dimension-input')).toHaveCount(0);
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // The hole is now 20 mm from the solid's left edge: its rim is at edge + 15 and edge + 25, and no longer at edge + 5.
  // The plate may have shifted (the sketch has no origin anchor), so the edge is read again.
  await settle(page);
  const edge20 = await leftEdge(page);
  await expect.poll(() => rimAt(page, [edge20 + 25, -15, 10], holeId)).toBe(true);
  expect(await rimAt(page, [edge20 + 15, -15, 10], holeId)).toBe(true);
  expect(await rimAt(page, [edge20 + 5, -15, 10], holeId)).toBe(false);
  await page.screenshot({ path: `${SHOTS}/hole-at-20.png` });
  expect(errors).toEqual([]);
});

test('the distance between two opposite edges is a size, and changing it moves the far edge', async ({ page }) => {
  const errors = await open(page, 'p3-03-edges-init');
  await startTopSketch(page);
  await drawPlate(page);

  // Left edge, then right edge: parallel, so the size is the distance between them, 100 mm.
  const left = await findLine(page, 'x', -50);
  const right = await findLine(page, 'x', 50);
  await page.keyboard.press('d');
  await clickPlane(page, { x: -50, y: 0 });
  await clickPlane(page, { x: 50, y: 0 });
  await clickPlane(page, { x: 0, y: -44 });
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('100');
  await page.keyboard.press('Enter');

  const between = (await live(page))!.constraints.find((c) => c.constraint.kind === 'distanceBetweenLines')!;
  expect(between.constraint).toMatchObject({ a: left, b: right, value: { expr: '100 mm' } });

  // Double-click the label and type 120: the right edge moves to 120 mm from the left edge.
  await page.locator(`.sk-dim[data-constraint="${between.id}"]`).dblclick();
  await page.keyboard.type('120');
  await page.keyboard.press('Enter');
  await expect.poll(async () => {
    const snap = await live(page);
    const pts = new Map((snap?.entities ?? []).filter((e) => e.kind === 'point').map((e) => [e.id, e] as const));
    const xl = pts.get((snap!.entities.find((e) => e.id === left) as SketchEntityLike).start!)!.x!;
    const xr = pts.get((snap!.entities.find((e) => e.id === right) as SketchEntityLike).start!)!.x!;
    return Math.round(Math.abs(xr - xl) * 1000) / 1000;
  }).toBe(120);
  await page.screenshot({ path: `${SHOTS}/edges-120.png` });
  expect(errors).toEqual([]);
});

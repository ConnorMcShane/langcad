// P3-03b item 3, persistence, in the real app at 1280 px with real clicks and the real solver. The circle-to-left-edge size
// is driven by a named parameter (gap), so it can change with the sketch closed. The shape (the four sides' corners, the
// hole's centre, the body's volume and bounds) is read from the app after each step and compared:
//   - corners within 0.01 mm of the shape before the step, and the hole at the size the parameter gives;
//   - body volume equal (the same hole in the same plate: the volume does not depend on where the hole is).
// Steps: (a) place 12, undo and redo the placement inside the sketch, finish, extrude, save, reload; (b) gap to 20 with the
// sketch closed, undo, redo, save, reload; (c) download the project file and open it back.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test-results/dimension-save-reload';
type Pt = { x: number; y: number };
interface Ent {
  id: string;
  kind: string;
  x?: number;
  y?: number;
  start?: string;
  end?: string;
  center?: string;
}
interface Snap {
  entities: Ent[];
  constraints: { id: string; constraint: { kind: string; value?: { expr: string }; line?: string; a?: unknown; b?: unknown } }[];
}
type HookWindow = {
  __sketchMode: { snapshot(): Snap | null; planeToPixel(p: Pt): Pt | null };
  __sketchStudio: { viewport(): { animating: boolean }; bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }> };
};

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

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchStudio.viewport().animating)).toBe(false);
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as HookWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function live(page: Page): Promise<Snap | null> {
  return page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot());
}

function pointOf(snap: Snap, id: string): Pt {
  const p = snap.entities.find((e) => e.id === id)!;
  return { x: p.x!, y: p.y! };
}

/** The ids of the four sides (picked once, when drawn) and the hole's centre. */
interface Sides {
  left: string;
  right: string;
  bottom: string;
  top: string;
  hole: string;
}

/** The shape as the app shows it: the solved corners of the four sides, the hole's centre, the body's volume and bounds. */
interface Shape {
  corners: Record<string, Pt>;
  hole: Pt;
  left: number;
  volume: number;
  bounds: number[];
}

/** Opens the sketch from its row, reads the shape, and closes it with Cancel (no commit, no undo step). */
async function readShape(page: Page, sides: Sides): Promise<Shape> {
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  const snap = (await live(page))!;
  const corners: Record<string, Pt> = {};
  for (const side of [sides.left, sides.right, sides.bottom, sides.top]) {
    const l = snap.entities.find((e) => e.id === side)!;
    for (const p of [l.start!, l.end!]) corners[p] = pointOf(snap, p);
  }
  const hole = snap.entities.find((e) => e.id === sides.hole)!;
  const centre = pointOf(snap, hole.center!);
  await page.getByTestId('sketch-cancel').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await settle(page);
  // The solid is rebuilt after a reload or a parameter change: wait for it before reading its volume.
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as HookWindow).__sketchStudio.bodies()).length)).toBe(1);
  await settle(page);
  const body = await page.evaluate(() => Object.values((window as unknown as HookWindow).__sketchStudio.bodies())[0]!);
  const leftStart = snap.entities.find((e) => e.id === sides.left)!.start!;
  return { corners, hole: centre, left: pointOf(snap, leftStart).x, volume: body.volume, bounds: body.bounds.min.concat(body.bounds.max) };
}

function expectSameShape(a: Shape, b: Shape, what: string): void {
  for (const [id, p] of Object.entries(a.corners)) {
    expect(Math.abs(b.corners[id]!.x - p.x), `${what}: ${id} x`).toBeLessThan(TOL);
    expect(Math.abs(b.corners[id]!.y - p.y), `${what}: ${id} y`).toBeLessThan(TOL);
  }
  expect(Math.abs(b.volume - a.volume) / a.volume, `${what}: volume ${a.volume} (bounds ${a.bounds.join(',')}) vs ${b.volume} (bounds ${b.bounds.join(',')})`).toBeLessThan(1e-6);
}

async function save(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
}

async function reload(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await settle(page);
}

test('a plate, a circle sized by the parameter gap: 12, undo, redo, extrude, save, reload; gap 20, undo, redo, save, reload; download and open', async ({ page }) => {
  test.setTimeout(240000);
  const errors = await open(page, 'p3-03b-persist-init');

  // The parameter gap = 12 mm, in the left panel, before the sketch opens.
  if (!(await page.getByTestId('param-new-name').isVisible())) await page.getByRole('button', { name: 'Add a parameter' }).click();
  await page.getByTestId('param-new-name').fill('gap');
  await page.getByTestId('param-new-expr').fill('12 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-row-gap')).toBeVisible();

  // The sketch: a 60 x 48 plate (two real clicks), a circle centred at (-15, 0), radius 5.
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -24 });
  await clickPlane(page, { x: 30, y: 24 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await clickPlane(page, { x: -15, y: 0 });
  await clickPlane(page, { x: -10, y: 0 });
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await live(page))?.entities.filter((e) => e.kind === 'circle').length).toBe(1);

  const snap0 = (await live(page))!;
  const sides: Sides = {
    left: findLine(snap0, 'x', -30),
    right: findLine(snap0, 'x', 30),
    bottom: findLine(snap0, 'y', -24),
    top: findLine(snap0, 'y', 24),
    hole: snap0.entities.find((e) => e.kind === 'circle')!.id,
  };
  const drawn = corners(snap0, sides);

  // The size circle to left edge, its value the parameter gap (typed by name).
  await page.keyboard.press('d');
  await clickPlane(page, { x: -15, y: 5 });
  await clickPlane(page, { x: -30, y: 0 });
  await clickPlane(page, { x: -46, y: -10 });
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('15');
  await page.getByTestId('sketch-dimension-input').fill('gap');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await live(page))?.constraints.filter((c) => c.constraint.kind === 'distanceToLine').length).toBe(1);
  // The constraint row appears before the solved positions are written back, so the read waits for them (under load the
  // solve can finish after the row shows). The same tolerances as before; a shape that never settles fails here.
  const centreId = (await live(page))!.entities.find((e) => e.id === sides.hole)!.center!;
  await expect.poll(async () => {
    const now = (await live(page))!;
    return Math.abs(pointOf(now, centreId).x - -30 - 12);
  }, { message: 'hole 12 mm from the left edge after placement', timeout: 15_000 }).toBeLessThan(TOL);
  const placed = (await live(page))!;
  for (const [id, p] of Object.entries(drawn)) {
    expect(Math.abs(pointOf(placed, id).x - p.x), `${id} x after placement`).toBeLessThan(TOL);
    expect(Math.abs(pointOf(placed, id).y - p.y), `${id} y after placement`).toBeLessThan(TOL);
  }

  // Undo and redo the placement inside the sketch: the size goes and comes back, and the plate stays where it was.
  await page.keyboard.press('Meta+z');
  await expect.poll(async () => (await live(page))?.constraints.filter((c) => c.constraint.kind === 'distanceToLine').length).toBe(0);
  await page.keyboard.press('Meta+Shift+z');
  await expect.poll(async () => (await live(page))?.constraints.filter((c) => c.constraint.kind === 'distanceToLine').length).toBe(1);
  const redone = (await live(page))!;
  for (const [id, p] of Object.entries(drawn)) {
    expect(Math.abs(pointOf(redone, id).x - p.x), `${id} x after redo`).toBeLessThan(TOL);
  }
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // Extrude 10 mm, and the shape before the save.
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as HookWindow).__sketchStudio.bodies()).length)).toBe(1);
  await settle(page);
  const shape12 = await readShape(page, sides);
  expect(Math.abs(shape12.hole.x - shape12.left - 12), 'hole 12 mm from the left edge, before save').toBeLessThan(TOL);
  await page.screenshot({ path: `${SHOTS}/a-12-before-save.png` });

  // (a) save, reload: the same shape.
  await save(page);
  await reload(page);
  const reloaded12 = await readShape(page, sides);
  expectSameShape(shape12, reloaded12, '(a) after reload');
  expect(Math.abs(reloaded12.hole.x - reloaded12.left - 12), '(a) hole 12 mm after reload').toBeLessThan(TOL);

  // (b) gap to 20 with the sketch closed, in the parameter row.
  await page.getByTestId('param-expr-gap').fill('20 mm');
  await page.getByTestId('param-expr-gap').press('Enter');
  await expect.poll(async () => {
    const s = await readShape(page, sides);
    return Math.round((s.hole.x - s.left) * 1000) / 1000;
  }).toBe(20);
  const shape20 = await readShape(page, sides);
  expectSameShape(shape12, shape20, '(b) 20, sketch closed');

  // Undo and redo of the parameter change: 12, then 20 again.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => {
    const s = await readShape(page, sides);
    return Math.round((s.hole.x - s.left) * 1000) / 1000;
  }).toBe(12);
  expectSameShape(shape12, await readShape(page, sides), '(c) undo to 12');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(async () => {
    const s = await readShape(page, sides);
    return Math.round((s.hole.x - s.left) * 1000) / 1000;
  }).toBe(20);
  expectSameShape(shape12, await readShape(page, sides), '(c) redo to 20');

  // Save at 20, reload: 20 comes back with the same shape.
  await save(page);
  await reload(page);
  const reloaded20 = await readShape(page, sides);
  expectSameShape(shape12, reloaded20, '(b) after reload at 20');
  expect(Math.abs(reloaded20.hole.x - reloaded20.left - 20), '(b) hole 20 mm after reload').toBeLessThan(TOL);
  await page.screenshot({ path: `${SHOTS}/b-20-after-reload.png` });

  // (d) download the project file at 20, make a fresh project, open the file: the same shape at 20.
  await page.getByTestId('project-menu-button').click();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('menu-download').click();
  const download = await downloading;
  const file = test.info().outputPath('project.sketch-studio-3d.json');
  await download.saveAs(file);
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-new').click();
  await settle(page);
  await page.getByTestId('project-file-input').setInputFiles(file);
  if (await page.getByTestId('unsaved-dialog').isVisible().catch(() => false)) await page.getByTestId('unsaved-keep').click();
  await settle(page);
  const opened = await readShape(page, sides);
  expectSameShape(shape12, opened, '(d) opened from the file');
  expect(Math.abs(opened.hole.x - opened.left - 20), '(d) hole 20 mm from the file').toBeLessThan(TOL);
  expect(errors).toEqual([]);
});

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

function corners(snap: Snap, sides: Sides): Record<string, Pt> {
  const out: Record<string, Pt> = {};
  for (const side of [sides.left, sides.right, sides.bottom, sides.top]) {
    const l = snap.entities.find((e) => e.id === side)!;
    for (const p of [l.start!, l.end!]) out[p] = pointOf(snap, p);
  }
  return out;
}

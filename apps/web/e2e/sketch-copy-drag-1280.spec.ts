// P3-11b, real clicks at 1280 x 800: a mirrored copy made by the app's Mirror tool is dragged (a side, a corner sideways,
// a circle's centre). The original and its copy follow the mirror; each drag is one undo step. Hand values are in the
// comments. (The offset copies' corner, side, centre and rim are in offset-1280.spec.ts.)

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface SketchEnt { id: string; kind: string; x?: number; y?: number; radius?: number; center?: string }
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): { entities: SketchEnt[]; pending?: number } | null;
    tool(): string;
  };
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('sketch-copy-drag-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('sketch-copy-drag-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function startSketch(page: Page): Promise<string[]> {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  return errors;
}

async function clickSketchPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function sketchPixel(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  return px;
}

/** A press at one plane point, six steps, and a release: one drag. */
async function dragBy(page: Page, from: Pt, to: Pt): Promise<void> {
  const f = await sketchPixel(page, from);
  const t = await sketchPixel(page, to);
  await page.mouse.move(f.x, f.y);
  await page.mouse.down();
  await page.mouse.move(t.x, t.y, { steps: 6 });
  await page.mouse.up();
}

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
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.snapshot()?.pending ?? 0))).toBe(0);
}

async function entities(page: Page): Promise<SketchEnt[]> {
  return (await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.snapshot()?.entities ?? [])) as SketchEnt[];
}

/** Every point at the given positions (within 0.05 mm). */
async function pointsAt(page: Page, pts: Pt[]): Promise<boolean> {
  const pp = (await entities(page)).filter((e) => e.kind === 'point');
  return pts.every((p) => pp.some((e) => Math.hypot(e.x! - p.x, e.y! - p.y) < 0.05));
}

/** The axis's x, from its two end points (the axis is a free line: a drag can move it). */
async function axisX(page: Page): Promise<number> {
  const pp = (await entities(page)).filter((e) => e.kind === 'point');
  const top = pp.find((e) => Math.abs(e.y! - 20) < 0.05 && Math.abs(e.x!) < 5)!;
  const bottom = pp.find((e) => Math.abs(e.y! + 20) < 0.05 && Math.abs(e.x!) < 5)!;
  return (top.x! + bottom.x!) / 2;
}

/** The copy point is the original's mirror image about the axis: the midpoint is on the axis, and the pair share y. */
async function mirrorOf(page: Page, original: Pt, copy: Pt): Promise<boolean> {
  const ax = await axisX(page);
  const mid = { x: (original.x + copy.x) / 2 };
  return Math.abs(mid.x - ax) < 0.05 && Math.abs(original.y - copy.y) < 0.05;
}

/** The axis x = 0, a 10 by 10 square from (10,0) to (20,10), and its mirror across the axis (Shift+M, real clicks). */
async function mirroredSquare(page: Page): Promise<void> {
  await line(page, { x: 0, y: -20 }, { x: 0, y: 20 });
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: 10, y: 0 });
  await clickSketchPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await waitSettled(page);
  await page.keyboard.press('Shift+M');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('mirror');
  for (const side of [{ x: 15, y: 0 }, { x: 20, y: 5 }, { x: 15, y: 10 }, { x: 10, y: 5 }]) await clickSketchPlane(page, side);
  await page.keyboard.press('Enter');
  await clickSketchPlane(page, { x: 0, y: 15 });
  await waitSettled(page);
  await expect.poll(() => pointsAt(page, [{ x: -10, y: 0 }, { x: -20, y: 10 }])).toBe(true);
}

test('a mirrored copy: its top side dragged up 4 mm moves the copy and the original together to y 14; one undo', async ({ page }) => {
  const errors = await startSketch(page);
  await mirroredSquare(page);
  // Hand values: the top side is at y 10 for both the original (x 10..20) and the copy (x -20..-10). Dragged up 4 mm,
  // both are at y 14; the mirror keeps the copy's corners at x -10 and -20, and the original's at 10 and 20.
  await dragBy(page, { x: -15, y: 10 }, { x: -15, y: 14 });
  await waitSettled(page);
  await expect.poll(() => pointsAt(page, [{ x: -10, y: 14 }, { x: -20, y: 14 }, { x: 10, y: 14 }, { x: 20, y: 14 }])).toBe(true);
  await expect(page.getByTestId('sketch-status')).not.toContainText('Could not move there');
  await page.keyboard.press('Control+z');
  await waitSettled(page);
  await expect.poll(() => pointsAt(page, [{ x: -10, y: 10 }, { x: 10, y: 10 }])).toBe(true);
  expect(errors).toEqual([]);
});

test('a mirrored copy: its corner dragged sideways 4 mm: the copy corner goes to x -14 and the original to x 14; one undo', async ({ page }) => {
  const errors = await startSketch(page);
  await mirroredSquare(page);
  // Hand values: the copy corner (-10,10) moves to (-14,10), the pointer. Its left side is vertical, so the bottom corner
  // (-10,0) goes to (-14,0). The original corners are their mirror images about the axis; the axis is a free line, so the
  // solver may move it (it is not fixed by the user), and the pairs stay mirrored about wherever it is.
  await dragBy(page, { x: -10, y: 10 }, { x: -14, y: 10 });
  await waitSettled(page);
  await expect.poll(() => pointsAt(page, [{ x: -14, y: 10 }, { x: -14, y: 0 }])).toBe(true);
  // The original's corners sit at x 14 (their mirror images about the axis, which stays at x 0); look them up there.
  const originalAt = async (y: number) => (await entities(page)).filter((e) => e.kind === 'point').find((e) => Math.abs(e.y! - y) < 0.05 && e.x! > 5 && e.x! < 15)!;
  const o10 = await originalAt(10);
  const o0 = await originalAt(0);
  // The axis stays at x 0 (held for the drag), so the original corners are the exact mirror images: x 14.
  expect(await axisX(page)).toBeCloseTo(0, 2);
  expect(Math.abs(o10.x! - 14)).toBeLessThan(0.01);
  expect(Math.abs(o0.x! - 14)).toBeLessThan(0.01);
  expect(await mirrorOf(page, { x: o10.x!, y: o10.y! }, { x: -14, y: 10 })).toBe(true);
  expect(await mirrorOf(page, { x: o0.x!, y: o0.y! }, { x: -14, y: 0 })).toBe(true);
  await expect(page.getByTestId('sketch-status')).not.toContainText('Could not move there');
  await page.keyboard.press('Control+z');
  await waitSettled(page);
  await expect.poll(() => pointsAt(page, [{ x: -10, y: 10 }, { x: 10, y: 0 }])).toBe(true);
  expect(errors).toEqual([]);
});

test('a mirrored circle: its centre dragged from (-10, 0) to (-13, 0) moves its mirror to (13, 0); the radius 3 stays; one undo', async ({ page }) => {
  const errors = await startSketch(page);
  await line(page, { x: 0, y: -20 }, { x: 0, y: 20 });
  // A circle of radius 3 centred at (10, 0), made with the circle tool (centre, then a point on its edge).
  await page.keyboard.press('c');
  await clickSketchPlane(page, { x: 10, y: 0 });
  await clickSketchPlane(page, { x: 13, y: 0 });
  await page.keyboard.press('Escape');
  await waitSettled(page);
  await page.keyboard.press('Shift+M');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('mirror');
  await clickSketchPlane(page, { x: 13, y: 0 });
  await page.keyboard.press('Enter');
  await clickSketchPlane(page, { x: 0, y: 15 });
  await waitSettled(page);
  // The mirror's centre sits at (-10, 0); the copy circle is the one whose centre is there.
  await expect.poll(() => pointsAt(page, [{ x: -10, y: 0 }])).toBe(true);
  await dragBy(page, { x: -10, y: 0 }, { x: -13, y: 0 });
  await waitSettled(page);
  // The copy centre is at the pointer, the original centre is its exact mirror image (13, 0), and the axis stays at x 0.
  await expect.poll(() => pointsAt(page, [{ x: -13, y: 0 }, { x: 13, y: 0 }])).toBe(true);
  expect(await axisX(page)).toBeCloseTo(0, 2);
  const radii = (await entities(page)).filter((e) => e.kind === 'circle').map((e) => e.radius!);
  expect(radii.length).toBe(2);
  for (const r of radii) expect(Math.abs(r - 3)).toBeLessThan(0.01);
  await expect(page.getByTestId('sketch-status')).not.toContainText('Could not move there');
  await page.keyboard.press('Control+z');
  await waitSettled(page);
  await expect.poll(() => pointsAt(page, [{ x: -10, y: 0 }])).toBe(true);
  expect(errors).toEqual([]);
});

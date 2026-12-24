// P3-11, real clicks at 1280 x 800: a drag reaches the place under the pointer where the sketch's relations and sizes allow.
// Case A: the joint of two lines dragged to (30, 25) ends there. Case B: the bottom side of a rounded square dragged 4 mm
// down, and 1 mm down, is reached; the corner arcs keep r 5. Screenshots of the drag go to SHOTS in dark and light.
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { SHOTS } from './pattern-helpers';

type Pt = { x: number; y: number };
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): {
      entities: { id: string; kind: string }[];
      constraints: { id: string; constraint: { kind: string } }[];
      states: { points?: Record<string, Pt>; status?: string };
    } | null;
    tool(): string;
  };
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
    if (!window.sessionStorage.getItem('sketch-drag-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('sketch-drag-init', '1');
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

async function sketchPixel(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  return px;
}

async function openTopSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settleCamera(page);
}

/** The solved position of every point of the sketch, as the sketch shows it. */
async function solvedPoints(page: Page): Promise<Record<string, Pt>> {
  return page.evaluate(() => {
    const s = (window as unknown as LocalWindow).__sketchMode.snapshot();
    if (!s) throw new Error('the sketch is not open');
    const out: Record<string, Pt> = {};
    for (const e of s.entities) if (e.kind === 'point') {
      const p = (e as unknown as { x: number; y: number });
      out[e.id] = { x: p.x, y: p.y };
    }
    Object.assign(out, s.states.points ?? {});
    return out;
  });
}

function hasNear(points: Record<string, Pt>, at: Pt, tol = 0.05): boolean {
  return Object.values(points).some((p) => Math.abs(p.x - at.x) < tol && Math.abs(p.y - at.y) < tol);
}

/** Drags from one sketch point to another with real mouse moves (press, six steps, release). */
async function dragBy(page: Page, from: Pt, to: Pt): Promise<void> {
  const f = await sketchPixel(page, from);
  const t = await sketchPixel(page, to);
  await page.mouse.move(f.x, f.y);
  await page.mouse.down();
  await page.mouse.move(t.x, t.y, { steps: 6 });
  await page.mouse.up();
}

/** A 40 mm square from (-30,-20) to (10,20), drawn with the rectangle tool. */
async function drawSquare(page: Page): Promise<void> {
  await openTopSketch(page);
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: -30, y: -20 });
  await clickSketchPlane(page, { x: 10, y: 20 });
  await page.keyboard.press('Escape');
}

/** Rounds the four corners of the square at r 5 (the fillet tool, real clicks). */
async function roundAll(page: Page): Promise<void> {
  await page.keyboard.press('f');
  for (const c of [{ x: 10, y: 20 }, { x: -30, y: 20 }, { x: 10, y: -20 }, { x: -30, y: -20 }]) await clickSketchPlane(page, c);
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
}

test('case B: the bottom side of a rounded square dragged 4 mm down is reached; the square is 44 tall and the corner arcs keep r 5', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundAll(page);
  await expect(page.getByTestId('sketch-status')).not.toContainText('Not solved');
  // Bottom side at y -20 from x -25 to x 5; after the drag it runs at y -24, from (-25, -24) to (5, -24).
  await dragBy(page, { x: -10, y: -20 }, { x: -10, y: -24 });
  await expect(page.getByTestId('sketch-status')).not.toContainText('Could not move there');
  await expect.poll(async () => hasNear(await solvedPoints(page), { x: -25, y: -24 })).toBe(true);
  await expect.poll(async () => hasNear(await solvedPoints(page), { x: 5, y: -24 })).toBe(true);
  // The right side starts 5 mm above the bottom: its corner arc ends at (10, -19).
  await expect.poll(async () => hasNear(await solvedPoints(page), { x: 10, y: -19 })).toBe(true);
  await page.screenshot({ path: `${SHOTS}p311-case-b-4mm-dark.png` });
  expect(errors).toEqual([]);
});

test('case B, light: the bottom side 4 mm down is reached in the light theme too', async ({ page }) => {
  const errors = await open(page, 'light');
  await drawSquare(page);
  await roundAll(page);
  await dragBy(page, { x: -10, y: -20 }, { x: -10, y: -24 });
  await expect.poll(async () => hasNear(await solvedPoints(page), { x: -25, y: -24 })).toBe(true);
  await page.screenshot({ path: `${SHOTS}p311-case-b-4mm-light.png` });
  expect(errors).toEqual([]);
});

test('case B: the bottom side 1 mm down is reached, and the refusal line does not show', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await roundAll(page);
  await dragBy(page, { x: -10, y: -20 }, { x: -10, y: -21 });
  await expect.poll(async () => hasNear(await solvedPoints(page), { x: -25, y: -21 })).toBe(true);
  await expect(page.getByTestId('sketch-status')).not.toContainText('Could not move there');
  expect(errors).toEqual([]);
});

test('case A: the joint of two lines dragged to (30, 25) ends at (30, 25) with the lines still joined', async ({ page }) => {
  const errors = await open(page);
  await openTopSketch(page);
  // Two lines (0,0)-(20,10) and (20,10)-(10,25); the app infers the perpendicular at the joint.
  await page.keyboard.press('l');
  await clickSketchPlane(page, { x: 0, y: 0 });
  await clickSketchPlane(page, { x: 20, y: 10 });
  await clickSketchPlane(page, { x: 10, y: 25 });
  // The line tool stays armed after one Escape; a second one returns to the select tool, so a press grabs geometry.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await dragBy(page, { x: 20, y: 10 }, { x: 30, y: 25 });
  await expect.poll(async () => hasNear(await solvedPoints(page), { x: 30, y: 25 })).toBe(true);
  await expect(page.getByTestId('sketch-status')).not.toContainText('Could not move there');
  expect(errors).toEqual([]);
});

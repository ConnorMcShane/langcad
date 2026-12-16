// P3-03c: the outer sides of an unsized rectangle stay where they are when a corner radius changes (acceptance test from
// the corner author, P3-04b). Only the arcs and the cut ends move. No fixed relation is added to the sketch.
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
  // Saved, reloaded: the stored sketch keeps its outer corners, and the solid is the same.
  await save(page);
  await page.reload();
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), 10 * (1600 - 2 * CORNER_REMOVED(12)));
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(async () => Object.keys(await outerCorners(page))).toHaveLength(2);
  const outerReloaded = await outerCorners(page);
  for (const k of Object.keys(outerBefore)) {
    expect(outerReloaded[k]!.x).toBeCloseTo(outerBefore[k]!.x, 3);
    expect(outerReloaded[k]!.y).toBeCloseTo(outerBefore[k]!.y, 3);
  }
  await page.getByTestId('sketch-cancel').click();
  expect(errors).toEqual([]);
});

test('two corners of an unsized rectangle, chamfered 5 mm, then both legs changed to 8 mm: the outer corners stay put', async ({ page }) => {
  const errors = await open(page);
  await drawSquare(page);
  await page.keyboard.press('Shift+F');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('chamfer');
  await clickSketchPlane(page, { x: 10, y: 20 });
  await clickSketchPlane(page, { x: -30, y: -20 });
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const outerBefore = await outerCorners(page);
  expect(Object.keys(outerBefore)).toHaveLength(2);

  const legs = (await snapshot(page))!.constraints.filter((c) => c.constraint.kind === 'distanceToLine');
  expect(legs).toHaveLength(4);
  for (const leg of legs) {
    await page.locator(`.sk-dim[data-constraint="${leg.id}"]`).dblclick();
    const box = page.getByTestId('sketch-dimension-input');
    await expect(box).toBeVisible();
    await box.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('8 mm');
    await page.keyboard.press('Enter');
    await expect(box).toHaveCount(0);
  }
  await expect.poll(async () => (await snapshot(page))!.constraints.filter((c) => c.constraint.kind === 'distanceToLine').every((c) => c.constraint.value?.expr === '8 mm')).toBe(true);

  const outerAfter = await outerCorners(page);
  expect(Object.keys(outerAfter)).toHaveLength(2);
  for (const k of Object.keys(outerBefore)) {
    expect(outerAfter[k]!.x).toBeCloseTo(outerBefore[k]!.x, 3);
    expect(outerAfter[k]!.y).toBeCloseTo(outerBefore[k]!.y, 3);
  }
  await page.keyboard.press('Escape');
  await extrude10(page);
  // Two chamfers of 8 mm: each removes a right triangle of 8 * 8 / 2 = 32 mm2.
  await expect.poll(() => volume(page)).toBeGreaterThan(0);
  expectVolume(await volume(page), 10 * (1600 - 2 * 32));
  expect(errors).toEqual([]);
});


async function save(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
}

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


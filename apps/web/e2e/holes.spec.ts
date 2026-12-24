// Holes at 1280 x 800 with real mouse clicks. A 40 x 20 mm block is extruded 10 mm from a rectangle on the Top plane. Four
// points are drawn on the same plane, and a hole is made at them from the 3D view. Every volume is worked out by hand in
// the comments: the block is 40 x 20 x 10 = 8000 mm3, and a hole of diameter d through a thickness t takes pi d^2 t / 4.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
  project(p: [number, number, number]): Pt;
  modelling(): { status: string; busy: boolean; document: { features: { id: string; name: string; kind: string }[] }; canUndo: boolean; canRedo: boolean };
}
interface SketchModeHook {
  planeToPixel(p: Pt): Pt | null;
}
interface LocalWindow {
  __sketchStudio: StudioHook;
  __sketchMode: SketchModeHook;
}

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p402/';

/** The block: 40 x 20 mm, 10 mm high, from z = 0. */
const BLOCK_VOLUME = 40 * 20 * 10;
/** The volume a through hole of diameter d takes out of thickness t: pi d^2 t / 4. */
const holeVolume = (d: number, t: number) => (Math.PI * d * d * t) / 4;

async function open(page: Page, theme: 'dark' | 'light' = 'dark'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((t) => {
    if (!window.sessionStorage.getItem('holes-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('holes-1280-init', '1');
    }
  }, theme);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

/** Waits until the camera has stopped turning. Clicks on the drawing are made only after this. */
async function settle(page: Page): Promise<void> {
  await settleCamera(page);
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** A click on a world point, in window pixels: the canvas position plus the canvas's place in the page. */
async function clickWorld(page: Page, p: [number, number, number]): Promise<void> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  const c = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.project(q), p);
  await page.mouse.move(box.x + c.x, box.y + c.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** Window pixels of a world point on the canvas. */
async function pixelOf(page: Page, p: [number, number, number]): Promise<Pt> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  const c = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.project(q), p);
  return { x: box.x + c.x, y: box.y + c.y };
}

/** The points whose pixel is not the canvas itself (a dialog or another element is on top of them). */
async function pointsCovered(page: Page, points: [number, number, number][]): Promise<[number, number, number][]> {
  const covered: [number, number, number][] = [];
  for (const p of points) {
    const px = await pixelOf(page, p);
    const onCanvas = await page.evaluate((q) => {
      const el = document.elementFromPoint(q.x, q.y);
      return el?.tagName === 'CANVAS';
    }, px);
    if (!onCanvas) covered.push(p);
  }
  return covered;
}

async function bodyVolumes(page: Page): Promise<number[]> {
  return page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies()).map((b) => b.volume));
}

async function waitIdle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.modelling().busy)).toBe(false);
}

/** A 40 x 20 mm block from a rectangle on the Top plane, extruded 10 mm with real clicks. */
async function makeBlock(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -20, y: -10 });
  await clickPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => bodyVolumes(page).then((v) => v.length)).toBe(1);
}

/** Four points at (+-12, +-4) on the Top plane, drawn with the Point tool. */
async function makePointSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await page.keyboard.press('p');
  for (const [x, y] of [[-12, -4], [12, -4], [-12, 4], [12, 4]] as const) await clickPlane(page, { x, y });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

test('four M5 normal holes from sketch points, picked in the view: 8000 - 4 x pi x 2.75^2 x 10 mm3', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketch(page);
  await waitIdle(page);

  await page.getByTestId('new-hole').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await settle(page);
  const points = [[-12, -4, 0], [12, -4, 0], [-12, 4, 0], [12, 4, 0]] as [number, number, number][];
  // The dialog moves the view clear of its box on opening, so every point can be clicked.
  expect(await pointsCovered(page, points)).toEqual([]);
  // The new hole starts with the four points of the sketch picked. Each point is clicked in the 3D view, not in the list:
  // a click removes a picked point, and a second click picks it again.
  await expect(page.getByTestId('hole-points-count')).toHaveText('(4 picked)');
  for (const p of points) await clickWorld(page, p);
  await expect(page.getByTestId('hole-points-count')).toHaveText('(0 picked)');
  for (const p of points) await clickWorld(page, p);
  await expect(page.getByTestId('hole-points-count')).toHaveText('(4 picked)');
  await expect(page.getByTestId('field-hole-size')).toHaveValue('M5');
  await expect(page.getByTestId('field-hole-fit')).toHaveValue('normal');
  await expect(page.getByTestId('field-diameter')).toHaveValue('5.5 mm');
  await page.screenshot({ path: SHOTS + 'hole-dialog-points.png' });

  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  const volume = (await bodyVolumes(page))[0]!;
  expect(Math.abs(volume - (BLOCK_VOLUME - 4 * holeVolume(5.5, 10))) / volume).toBeLessThan(0.001);
  await page.screenshot({ path: SHOTS + 'hole-four-m5.png' });

  // One undo step removes the holes; redo brings them back with the same volume.
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expect.poll(async () => (await bodyVolumes(page))[0]).toBe(BLOCK_VOLUME);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  await expect.poll(async () => (await bodyVolumes(page))[0]).toBeCloseTo(volume, 3);

  // The document is saved on this computer; a reload shows the same holes.
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expect.poll(async () => (await bodyVolumes(page))[0] ?? 0, { timeout: 20_000 }).toBeCloseTo(volume, 3);
  expect(errors).toEqual([]);
});

test('a counterbore from the M5 row, 9.75 mm by 5 mm, on two M5 points: 8000 - 2 x (pi x 4.875^2 x 5 + pi x 2.75^2 x 5) mm3; a typed head is by hand until reset', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketch(page);
  await waitIdle(page);

  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settle(page);
  // Two points on the same side are 24 mm apart, so their 9.5 mm counterbores do not meet.
  expect(await pointsCovered(page, [[-12, -4, 0], [12, -4, 0]])).toEqual([]);
  await clickWorld(page, [-12, -4, 0]);
  await clickWorld(page, [12, -4, 0]);
  await expect(page.getByTestId('hole-points-count')).toHaveText('(2 picked)');
  await page.getByTestId('field-hole-head').selectOption('counterbore');
  // The M5 row of the Ames and Unbrako tables: 9.75 mm across, 5 mm deep (flush with the 5 mm head).
  await expect(page.getByTestId('field-head-diameter')).toHaveValue('9.75 mm');
  await expect(page.getByTestId('field-head-depth')).toHaveValue('5 mm');
  await expect(page.getByTestId('hole-head-table')).toBeVisible();
  // Typing a diameter sets it by hand, and the note offers the table value back.
  await page.getByTestId('field-head-diameter').fill('9 mm');
  await expect(page.getByTestId('hole-head-by-hand')).toContainText('9.75 mm');
  await page.getByTestId('hole-head-reset').click();
  await expect(page.getByTestId('field-head-diameter')).toHaveValue('9.75 mm');
  await expect(page.getByTestId('hole-head-by-hand')).toHaveCount(0);
  await expect(page.getByTestId('dialog-status')).toContainText('Preview builds');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  const removed = 2 * (Math.PI * 4.875 * 4.875 * 5 + Math.PI * 2.75 * 2.75 * 5);
  const volume = (await bodyVolumes(page))[0]!;
  expect(Math.abs(volume - (BLOCK_VOLUME - removed)) / volume).toBeLessThan(0.001);
  await page.screenshot({ path: SHOTS + 'hole-counterbore.png' });
  expect(errors).toEqual([]);
});

test('a through hole follows the block when it gets thicker: 40 x 20 x 14 - 4 x pi x 2.75^2 x 14 mm3', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketch(page);
  await waitIdle(page);
  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settle(page);
  const points = [[-12, -4, 0], [12, -4, 0], [-12, 4, 0], [12, 4, 0]] as [number, number, number][];
  expect(await pointsCovered(page, points)).toEqual([]);
  // The four points come picked from the sketch.
  await expect(page.getByTestId('hole-points-count')).toHaveText('(4 picked)');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);

  // Edit the extrude to 14 mm, by double-clicking it in the feature list.
  await page.getByText('Extrude 1', { exact: true }).first().dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('14 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  const volume = (await bodyVolumes(page))[0]!;
  const expected = 40 * 20 * 14 - 4 * holeVolume(5.5, 14);
  expect(Math.abs(volume - expected) / volume).toBeLessThan(0.001);
  expect(errors).toEqual([]);
});

test('light theme: the hole dialog is on screen, its header stays visible, and an empty pick says what to do', async ({ page }) => {
  const errors = await open(page, 'light');
  await makeBlock(page);
  await makePointSketch(page);
  await waitIdle(page);
  await page.getByTestId('new-hole').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await settle(page);
  // The points come picked: clicking each in the view removes it, so no point is chosen.
  const points = [[-12, -4, 0], [12, -4, 0], [-12, 4, 0], [12, 4, 0]] as [number, number, number][];
  for (const p of points) await clickWorld(page, p);
  await expect(page.getByTestId('hole-points-count')).toHaveText('(0 picked)');
  // OK with no point chosen: the field says what to do, and nothing is made.
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('hole-points-error')).toContainText('Choose at least one point');
  await expect(dialog).toBeVisible();
  // The dialog box and its tick and cross are inside the window.
  const box = await page.getByTestId('dialog-box').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1280);
  expect(box!.y + box!.height).toBeLessThanOrEqual(800);
  const ok = await page.getByTestId('dialog-ok').boundingBox();
  expect(ok!.y).toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: SHOTS + 'hole-dialog-light-empty.png' });
  await page.getByTestId('dialog-cancel').click();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a head typed by hand is kept when the screw size changes, and the reset takes the size table again', async ({ page }) => {
  await open(page);
  await makeBlock(page);
  await makePointSketch(page);
  await waitIdle(page);
  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settle(page);
  await page.getByTestId('field-hole-head').selectOption('countersink');
  // ISO 10642 M5: the maximum cone diameter is 11.2 mm, at 90 deg.
  await expect(page.getByTestId('field-head-diameter')).toHaveValue('11.2 mm');
  await expect(page.getByTestId('field-head-angle')).toHaveValue('90 deg');
  // Typed by hand: 12 mm. Changing the screw size to M6 must not overwrite it, and must say so.
  await page.getByTestId('field-head-diameter').fill('12 mm');
  await page.getByTestId('field-hole-size').selectOption('M6');
  await expect(page.getByTestId('field-head-diameter')).toHaveValue('12 mm');
  await expect(page.getByTestId('field-diameter')).toHaveValue('6.6 mm');
  await expect(page.getByTestId('hole-head-by-hand')).toContainText('Head typed by hand');
  await page.screenshot({ path: SHOTS + 'hole-head-by-hand.png' });
  // The reset gives the M6 countersink: ISO 10642 M6 maximum cone diameter, 13.44 mm.
  await page.getByTestId('hole-head-reset').click();
  await expect(page.getByTestId('field-head-diameter')).toHaveValue('13.44 mm');
  await expect(page.getByTestId('hole-head-by-hand')).toHaveCount(0);
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
});

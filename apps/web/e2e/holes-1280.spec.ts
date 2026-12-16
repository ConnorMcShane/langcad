// Holes at 1280 x 800 with real mouse clicks. A 40 x 20 mm block is extruded 10 mm from a rectangle on the Top plane. Four
// points are drawn on the same plane, and a hole is made at them from the 3D view. Every volume is worked out by hand in
// the comments: the block is 40 x 20 x 10 = 8000 mm3, and a hole of diameter d through a thickness t takes pi d^2 t / 4.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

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
    if (!window.sessionStorage.getItem('holes-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('holes-1280-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

/** Waits until the camera has stopped turning. Clicks on the drawing are made only after this. */
async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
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

/** Pans the view by a middle-button drag over the canvas, then waits for the camera to stop. */
async function panView(page: Page, dx: number, dy: number): Promise<void> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  const x = box.x + box.width * 0.7;
  const y = box.y + box.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await settle(page);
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
  // The dialog covers the left of the view. A point under it is not clickable, so the view is panned until all four show.
  if ((await pointsCovered(page, points)).length > 0) await panView(page, 260, 0);
  expect(await pointsCovered(page, points)).toEqual([]);
  // Each point is clicked in the 3D view, not in the list.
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
  expect(errors).toEqual([]);
});

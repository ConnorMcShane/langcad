// From an empty part at 1280 px, with real mouse clicks only: Sketch, Top, a 60 x 40 rectangle, a circle inside it,
// Finish, Extrude, OK. Then the solid's volume is checked, and that it is on screen in the 3D view.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
interface SketchModeHook {
  planeToPixel(p: Pt): Pt | null;
}
interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
  project(p: [number, number, number]): Pt;
  pickCanvas(x: number, y: number): unknown;
}
interface LocalWindow {
  __sketchMode: SketchModeHook;
  __sketchStudio: StudioHook;
}
const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p308/';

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
    if (!window.sessionStorage.getItem('extrude-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('extrude-1280-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
}

async function clickSketchPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

test('an empty part at 1280 px: Sketch, Top, rectangle, circle, Finish, Extrude, OK gives a visible solid of the right volume', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('.viewport-empty')).toContainText('Choose Sketch in the toolbar');

  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settle(page);

  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: -30, y: -20 });
  await clickSketchPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await clickSketchPlane(page, { x: 0, y: 0 });
  await clickSketchPlane(page, { x: 8, y: 0 });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + 'p308-1280-sketch.png' });

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.locator('input[data-testid^="region-sk_"]:checked')).toHaveCount(1);
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as LocalWindow).__sketchStudio.bodies()).length)).toBe(1);

  // 60 x 40 minus the r 8 hole, extruded 10 mm: the outer boundary with its hole open.
  const body = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!);
  const exact = (60 * 40 - Math.PI * 8 * 8) * 10;
  expect(Math.abs(body.volume - exact) / exact).toBeLessThan(0.001);
  expect(body.bounds.max[2]! - body.bounds.min[2]!).toBeCloseTo(10, 3);

  // The solid is on screen: a point on its top face, off the hole, projects inside the canvas, and a pick there finds it.
  const canvas = await page.getByTestId('viewport-canvas').boundingBox();
  const top = await page.evaluate(() => {
    const hook = (window as unknown as LocalWindow).__sketchStudio;
    return { p: hook.project([20, 10, 10]) };
  });
  expect(top.p.x).toBeGreaterThan(0);
  expect(top.p.y).toBeGreaterThan(0);
  expect(top.p.x).toBeLessThan(canvas!.width);
  expect(top.p.y).toBeLessThan(canvas!.height);
  const hit = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.pickCanvas(q.x, q.y), top.p);
  expect(hit).not.toBeNull();

  // The note about the new sketch clears once the document changes.
  await expect(page.getByTestId('viewport-notice')).toHaveCount(0);
  await page.screenshot({ path: SHOTS + 'p308-1280-extrude.png' });
  expect(errors).toEqual([]);
});

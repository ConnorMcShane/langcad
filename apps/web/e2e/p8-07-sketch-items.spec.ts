// P8-07, from an empty part at 1280 px with real mouse clicks: Sketch, Top, the Ellipse tool (centre, then the end of the major
// axis at 12 mm, then a point 5 mm across it), Finish, Extrude 10 mm. The solid's volume is checked against pi x 12 x 5 x 10, and
// the sketch is left without errors.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
interface SketchModeHook {
  planeToPixel(p: Pt): Pt | null;
}
interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
}
interface LocalWindow {
  __sketchMode: SketchModeHook;
  __sketchStudio: StudioHook;
}
const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p8-07/';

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
    if (!window.sessionStorage.getItem('p8-07-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('p8-07-init', '1');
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

test('an ellipse drawn in a sketch and extruded 10 mm gives a solid of volume pi x 12 x 5 x 10', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('.viewport-empty')).toContainText('Choose Sketch in the toolbar');

  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settle(page);

  // The Ellipse tool from the toolbar: one button, since the ellipse has one method.
  await page.getByTestId('sketch-tool-ellipse').click();
  await expect(page.getByTestId('sketch-tool-ellipse')).toHaveAttribute('aria-pressed', 'true');
  // Centre, the end of the major axis 12 mm away, then a point 5 mm across that axis.
  await clickSketchPlane(page, { x: 0, y: 0 });
  await clickSketchPlane(page, { x: 12, y: 0 });
  await clickSketchPlane(page, { x: 4, y: 5 });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + 'ellipse-sketch.png' });

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.locator('input[data-testid^="region-sk_"]:checked')).toHaveCount(1);
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as LocalWindow).__sketchStudio.bodies()).length)).toBe(1);

  // The hook reads the volume of the display mesh, which approximates the ellipse with chords: 0.12 % low here (the
  // kernel's exact B-rep volume is checked to 1e-6 in packages/kernel/test/p8-07-ellipse.test.ts). A rectangle of the same
  // area of the ellipse's bounding box (24 x 10) would be 27 % off, so 0.5 % still tells the ellipse from a rectangle.
  const body = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!);
  const exact = Math.PI * 12 * 5 * 10;
  expect(Math.abs(body.volume - exact) / exact).toBeLessThan(0.005);
  expect(body.bounds.max[2]! - body.bounds.min[2]!).toBeCloseTo(10, 3);
  await page.screenshot({ path: SHOTS + 'ellipse-extrude.png' });
  expect(errors).toEqual([]);
});

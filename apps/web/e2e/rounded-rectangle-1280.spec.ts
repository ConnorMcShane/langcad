// A rounded rectangle at 1280 x 800 with real clicks and keys (P3-12). A 40 x 20 mm rectangle with corners of radius r is
// extruded 10 mm. Its area is 40 x 20 - (4 - pi) r^2, worked out by hand in the comments: four quarter-circle corners
// are taken out, which is (1 - pi/4) r^2 each, so (4 - pi) r^2 in all. The volume is that area x 10 mm.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface StudioHook {
  bodies(): Record<string, { volume: number }>;
  modelling(): { status: string; busy: boolean };
}
interface SketchModeHook {
  planeToPixel(p: Pt): Pt | null;
}
interface LocalWindow {
  __sketchStudio: StudioHook;
  __sketchMode: SketchModeHook;
}

/** Area of a 40 x 20 mm rectangle with four corners of radius r, in mm2. */
const roundedArea = (r: number) => 40 * 20 - (4 - Math.PI) * r * r;
/** Volume of the block extruded 10 mm, in mm3. */
const roundedVolume = (r: number) => roundedArea(r) * 10;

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
    if (!window.sessionStorage.getItem('rounded-1280-init')) {
      window.localStorage.clear();
      window.sessionStorage.setItem('rounded-1280-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

/** A click on a point of the sketch plane, by the plane's own projection. */
async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function bodyVolumes(page: Page): Promise<number[]> {
  return page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies()).map((b) => b.volume));
}

async function waitIdle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.modelling().busy)).toBe(false);
}

/** Opens a sketch on the Top plane, with the rounded rectangle tool chosen by its shortcut. */
async function openRoundedTool(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('Shift+B');
  await expect(page.getByRole('button', { name: 'Rectangle: rounded' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('sketch-box')).toContainText('Click the first corner');
}

/** Finishes the sketch and extrudes it 10 mm with the feature dialog. */
async function extrudeTenMm(page: Page): Promise<void> {
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(async () => (await bodyVolumes(page)).length).toBe(1);
}

test.describe('rounded rectangle at 1280 px', () => {
  test('a typed radius of 4 mm: the corners are rounded, the block is extruded, and its volume is the area by hand, after a save and reload', async ({ page }) => {
    const errors = await open(page);
    await openRoundedTool(page);
    // Two real clicks on the plane: the corners (-20,-10) and (20,10), so the rectangle is 40 x 20 mm.
    await clickPlane(page, { x: -20, y: -10 });
    await clickPlane(page, { x: 20, y: 10 });
    await expect(page.getByTestId('sketch-box-hint')).toContainText('set the radius');
    await page.keyboard.type('4');
    await page.keyboard.press('Enter');
    await expect(page.locator('.sketch-box-message.is-error')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await extrudeTenMm(page);
    // 40 x 20 - (4 - pi) x 4^2 = 786.27 mm2, times 10 mm = 7862.66 mm3.
    const volume = (await bodyVolumes(page))[0]!;
    expect(Math.abs(volume - roundedVolume(4)) / roundedVolume(4)).toBeLessThan(0.001);

    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
    await page.reload();
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
    await expect.poll(async () => (await bodyVolumes(page))[0] ?? 0, { timeout: 20_000 }).toBeCloseTo(volume, 3);
    expect(errors).toEqual([]);
  });

  test('a radius by pointer is 3 mm from the nearest corner; a radius too large is refused in words and changes nothing', async ({ page }) => {
    const errors = await open(page);
    await openRoundedTool(page);
    await clickPlane(page, { x: -20, y: -10 });
    await clickPlane(page, { x: 20, y: 10 });
    // Too large: half the shorter side is 10 mm. The refusal is in words, and the radius stage stays open.
    await page.keyboard.type('11');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sketch-message')).toContainText('The radius is too large for this rectangle. It can be at most 10.00 mm');
    await expect(page.getByTestId('sketch-box-hint')).toContainText('set the radius');
    // Escape clears the typed value; a click 3 mm in from the corner (-20,-10) gives a 3 mm radius.
    await page.keyboard.press('Escape');
    await clickPlane(page, { x: -17, y: -7 });
    await expect(page.locator('.sketch-box-message.is-error')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await extrudeTenMm(page);
    // 40 x 20 - (4 - pi) x 3^2 = 792.27 mm2, times 10 mm = 7922.74 mm3.
    const volume = (await bodyVolumes(page))[0]!;
    expect(Math.abs(volume - roundedVolume(3)) / roundedVolume(3)).toBeLessThan(0.001);
    expect(errors).toEqual([]);
  });
});

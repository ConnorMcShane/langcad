// P3-04 extend at 1280 px, with real mouse clicks only. A square is drawn as a chain with its left side left short, the
// Extend tool lengthens that side down to the bottom edge, and the closed square is extruded to its volume. Each extend is
// one undo step, and the solid survives a save and a reload.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface LocalWindow {
  __sketchMode: { planeToPixel(p: Pt): Pt | null; snapshot(): { entities: unknown[] } | null; tool(): string };
  __sketchStudio: { bodies(): Record<string, { volume: number }> };
}
const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p308/';

/** A 40 x 40 square, extruded 10 mm. */
const SQUARE_VOLUME_10MM = 40 * 40 * 10;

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
    if (!window.sessionStorage.getItem('sketch-extend-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('sketch-extend-init', '1');
    }
  });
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

/** The whole entity list as text: it changes with every edit and comes back exactly on undo. */
async function sketchSignature(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify((window as unknown as LocalWindow).__sketchMode.snapshot()?.entities ?? null));
}

/** The square's three sides as a chain, and its left side stopping 6 mm short of the bottom corner. */
async function drawSquareWithShortSide(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settleCamera(page);
  await page.keyboard.press('l');
  await clickSketchPlane(page, { x: -30, y: -20 });
  await clickSketchPlane(page, { x: 10, y: -20 });
  await clickSketchPlane(page, { x: 10, y: 20 });
  await clickSketchPlane(page, { x: -30, y: 20 });
  await clickSketchPlane(page, { x: -30, y: -14 });
  await page.keyboard.press('Escape');
}

test('a short side extended to the bottom edge closes a square, which extrudes to its volume', async ({ page }) => {
  const errors = await open(page);
  await drawSquareWithShortSide(page);
  const before = await sketchSignature(page);

  await page.keyboard.press('Shift+E');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('extend');
  await clickSketchPlane(page, { x: -30, y: -10 });
  await expect.poll(() => sketchSignature(page)).not.toBe(before);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + 'extend-1280-closed.png' });

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]?.volume ?? 0)).toBeCloseTo(SQUARE_VOLUME_10MM, 0);
  const volume = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!.volume);
  expect(Math.abs(volume - SQUARE_VOLUME_10MM) / SQUARE_VOLUME_10MM).toBeLessThan(0.001);
  expect(errors).toEqual([]);
});

test('each extend is one undo step, and redo brings it back', async ({ page }) => {
  const errors = await open(page);
  await drawSquareWithShortSide(page);
  const before = await sketchSignature(page);
  await page.keyboard.press('Shift+E');
  await clickSketchPlane(page, { x: -30, y: -10 });
  await expect.poll(() => sketchSignature(page)).not.toBe(before);
  const after = await sketchSignature(page);

  await page.getByTestId('undo-button').click();
  await expect.poll(() => sketchSignature(page)).toBe(before);
  await page.getByTestId('redo-button').click();
  await expect.poll(() => sketchSignature(page)).toBe(after);
  expect(errors).toEqual([]);
});

test('an extended, closed square survives a save and a reload with its volume', async ({ page }) => {
  const errors = await open(page);
  await drawSquareWithShortSide(page);
  await page.keyboard.press('Shift+E');
  await clickSketchPlane(page, { x: -30, y: -10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as LocalWindow).__sketchStudio.bodies()).length)).toBe(1);

  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]?.volume ?? 0)).toBeCloseTo(SQUARE_VOLUME_10MM, 0);
  expect(errors).toEqual([]);
});

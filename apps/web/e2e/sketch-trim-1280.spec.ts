// P3-04 trim at 1280 px, with real mouse clicks only. Two overlapping squares are trimmed to one outline with the Trim tool,
// the outline is extruded and its volume checked. Each trim is one undo step, and the solid survives a save and a reload.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface LocalWindow {
  __sketchMode: { planeToPixel(p: Pt): Pt | null; snapshot(): { entities: unknown[] } | null; tool(): string };
  __sketchStudio: { bodies(): Record<string, { volume: number }> };
}
const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p308/';

/** Two overlapping 40 mm squares: A from (-30,-20) to (10,20), B from (-10,-10) to (30,30). Their union is 2600 mm2. */
const UNION_VOLUME_10MM = 2600 * 10;

/** The four pieces inside the other square: the middle of A's top, A's right side, B's left side and B's bottom. */
const INSIDE_PIECES: Pt[] = [
  { x: 0, y: 20 },
  { x: 10, y: 5 },
  { x: -10, y: 5 },
  { x: 0, y: -10 },
];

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
    if (!window.sessionStorage.getItem('sketch-trim-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('sketch-trim-init', '1');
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

async function drawOverlappingSquares(page: Page): Promise<void> {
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
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: -10, y: -10 });
  await clickSketchPlane(page, { x: 30, y: 30 });
  await page.keyboard.press('Escape');
}

/** The whole entity list as text: it changes with every trim and comes back exactly on undo. */
async function sketchSignature(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify((window as unknown as LocalWindow).__sketchMode.snapshot()?.entities ?? null));
}

test('two overlapping squares trimmed to one outline, then extruded: the solid has the union volume', async ({ page }) => {
  const errors = await open(page);
  await drawOverlappingSquares(page);
  const drawn = await sketchSignature(page);

  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('trim');
  for (const p of INSIDE_PIECES) await clickSketchPlane(page, p);
  await expect.poll(() => sketchSignature(page)).not.toBe(drawn);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + 'trim-1280-outline.png' });

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]?.volume ?? 0)).toBeCloseTo(UNION_VOLUME_10MM, 0);
  const volume = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!.volume);
  expect(Math.abs(volume - UNION_VOLUME_10MM) / UNION_VOLUME_10MM).toBeLessThan(0.001);
  expect(errors).toEqual([]);
});

test('each trim is one undo step, and redo brings it back', async ({ page }) => {
  const errors = await open(page);
  await drawOverlappingSquares(page);
  await page.keyboard.press('e');
  const states = [await sketchSignature(page)];
  for (const p of INSIDE_PIECES) {
    await clickSketchPlane(page, p);
    await expect.poll(() => sketchSignature(page)).not.toBe(states[states.length - 1]);
    states.push(await sketchSignature(page));
  }
  // Undo the four trims one at a time, back to the drawing.
  for (let i = INSIDE_PIECES.length - 1; i >= 0; i--) {
    await page.getByTestId('undo-button').click();
    await expect.poll(() => sketchSignature(page)).toBe(states[i]);
  }
  // Redo them one at a time, back to the outline.
  for (let i = 1; i <= INSIDE_PIECES.length; i++) {
    await page.getByTestId('redo-button').click();
    await expect.poll(() => sketchSignature(page)).toBe(states[i]);
  }
  expect(errors).toEqual([]);
});

test('a trimmed outline survives a save and a reload with its volume', async ({ page }) => {
  const errors = await open(page);
  await drawOverlappingSquares(page);
  await page.keyboard.press('e');
  for (const p of INSIDE_PIECES) await clickSketchPlane(page, p);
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
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]?.volume ?? 0)).toBeCloseTo(UNION_VOLUME_10MM, 0);
  expect(errors).toEqual([]);
});

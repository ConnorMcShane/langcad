// P3-04 trim joins and the Trim tool on the toolbar, at 1280 px, with real mouse input only. The trimmed outline keeps its
// meeting ends joined, so a size changed after the trim still leaves a closed outline that extrudes. A drag across several
// pieces trims them all as one action. The trim preview is captured in both themes.

import { mkdirSync } from 'node:fs';
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): {
      entities: { id: string; kind: string; x?: number; y?: number; end?: string }[];
      constraints: { id: string; constraint: { kind: string } }[];
    } | null;
    tool(): string;
  };
  __sketchStudio: { bodies(): Record<string, { volume: number }> };
}
const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p308/';

/** The pieces inside the other square, as in the trim spec: A's top, A's right side, B's left side and B's bottom. */
const INSIDE_PIECES: Pt[] = [
  { x: 0, y: 20 },
  { x: 10, y: 5 },
  { x: -10, y: 5 },
  { x: 0, y: -10 },
];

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
    if (!window.sessionStorage.getItem('sketch-trim-join-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('sketch-trim-join-init', '1');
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

async function sketchSignature(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify((window as unknown as LocalWindow).__sketchMode.snapshot()?.entities ?? null));
}

async function trimAll(page: Page): Promise<void> {
  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('trim');
  for (const p of INSIDE_PIECES) await clickSketchPlane(page, p);
  await page.keyboard.press('Escape');
}

test('the trimmed union keeps its meeting ends joined, and a size set after the trim still extrudes', async ({ page }) => {
  const errors = await open(page);
  await drawOverlappingSquares(page);
  await trimAll(page);

  // Give A's bottom edge (y = -20, outside B) a size of 50 mm, then finish and extrude.
  await page.keyboard.press('d');
  await clickSketchPlane(page, { x: -10, y: -20 });
  await clickSketchPlane(page, { x: -10, y: -30 });
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('50 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The solved right end of A's bottom edge, the sized one: its x is where A's right side stands after the size.
  const rightX = await page.evaluate(() => {
    const s = (window as unknown as LocalWindow).__sketchMode.snapshot();
    const size = s?.constraints.find((c) => c.constraint.kind === 'horizontalDistance');
    const line = s?.entities.find((e) => e.id === (size?.constraint as unknown as { a: { entity: string } }).a.entity);
    const end = s?.entities.find((e) => e.id === line?.end);
    return end?.x ?? NaN;
  });
  expect(rightX).toBeGreaterThan(-10);

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  // Hand check: A' spans 50 mm wide and 40 mm high, B spans 40 by 40, and they overlap over x from -10 to rightX and y from
  // -10 to 20, a 30 mm height. Union = 2000 + 1600 - (rightX + 10) * 30 mm2, and the extrude is 10 mm deep.
  const expected = 10 * (2000 + 1600 - (rightX + 10) * 30);
  // The rebuild can take longer than the default 5 s when the whole suite runs in parallel: wait up to 30 s for it.
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]?.volume ?? 0), { timeout: 30_000 }).toBeCloseTo(expected, 0);
  const volume = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!.volume);
  expect(Math.abs(volume - expected) / expected).toBeLessThan(0.001);
  expect(Object.keys(await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.bodies()))).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('a drag across several pieces trims them all as one undo step', async ({ page }) => {
  const errors = await open(page);
  await drawOverlappingSquares(page);
  const drawn = await sketchSignature(page);
  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('trim');

  // One real drag: press on the first piece, move through the others, release.
  const pixels: Pt[] = [];
  for (const p of INSIDE_PIECES) {
    const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
    if (!px) throw new Error('the sketch is not open');
    pixels.push(px);
  }
  await page.mouse.move(pixels[0]!.x, pixels[0]!.y);
  await page.mouse.down();
  for (let i = 1; i < pixels.length; i++) {
    await page.mouse.move(pixels[i]!.x, pixels[i]!.y, { steps: 12 });
  }
  await page.mouse.up();
  await expect.poll(() => sketchSignature(page)).not.toBe(drawn);
  const dragged = await sketchSignature(page);

  // One undo step brings back the drawing exactly; one redo returns the trimmed outline.
  await page.getByTestId('undo-button').click();
  await expect.poll(() => sketchSignature(page)).toBe(drawn);
  await page.getByTestId('redo-button').click();
  await expect.poll(() => sketchSignature(page)).toBe(dragged);
  expect(errors).toEqual([]);
});

/** The square of the extend spec: a polyline of three sides and a short left side, which the extend tool lengthens to close it. */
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

test('an extended square, then one side sized to 50 mm, still extrudes with its volume', async ({ page }) => {
  const errors = await open(page);
  await drawSquareWithShortSide(page);
  await page.keyboard.press('Shift+E');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('extend');
  await clickSketchPlane(page, { x: -30, y: -10 });
  await page.keyboard.press('Escape');

  // The bottom side (y = -20) is sized: it is the side that the extension closed the square against.
  await page.keyboard.press('d');
  await clickSketchPlane(page, { x: -10, y: -20 });
  await clickSketchPlane(page, { x: -10, y: -30 });
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('50 mm');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  // Hand check: the extended square is 40 mm high, and its bottom side sized to 50 mm makes it 50 mm wide. Volume = 50 * 40 * 10 mm3.
  const expected = 50 * 40 * 10;
  // The rebuild can take longer than the default 5 s when the whole suite runs in parallel: wait up to 30 s for it.
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]?.volume ?? 0), { timeout: 30_000 }).toBeCloseTo(expected, 0);
  const volume = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!.volume);
  expect(Math.abs(volume - expected) / expected).toBeLessThan(0.001);
  expect(Object.keys(await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.bodies()))).toHaveLength(1);
  expect(errors).toEqual([]);
});

for (const theme of ['dark', 'light'] as const) {
  test(`the trim preview shows the piece that will go, ${theme} theme at 1280`, async ({ page }) => {
    const errors = await open(page, theme);
    await drawOverlappingSquares(page);
    await page.keyboard.press('e');
    await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).toBe('trim');
    const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), INSIDE_PIECES[1]!);
    if (!px) throw new Error('the sketch is not open');
    await page.mouse.move(px.x, px.y);
    await page.waitForTimeout(150);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: SHOTS + `trim-preview-1280-${theme}.png` });
    await page.screenshot({ path: SHOTS + `trim-preview-zoom-${theme}.png`, clip: { x: 440, y: 250, width: 380, height: 300 } });
    expect(errors).toEqual([]);
  });
}

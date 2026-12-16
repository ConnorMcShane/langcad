// Patterns at 1280 x 800 with real mouse clicks. A 60 x 60 mm block is extruded 10 mm from a rectangle on the Top plane.
// One M5 hole is made at a sketch point, then it is repeated. Every volume is worked out by hand in the comments: the block
// is 60 x 60 x 10 = 36000 mm3, and one M5 normal hole through 10 mm takes pi x 2.75^2 x 10 = 237.583 mm3.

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

/** The block: 60 x 60 mm, 10 mm high. A ring of eight holes fits inside it. */
const BLOCK_VOLUME = 60 * 60 * 10;
/** The volume one M5 normal hole (5.5 mm, the clearance) takes out of 10 mm: pi d^2 t / 4. */
const HOLE_VOLUME = (Math.PI * 5.5 * 5.5 * 10) / 4;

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
    if (!window.sessionStorage.getItem('patterns-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('patterns-1280-init', '1');
    }
  }, theme);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** A click on a world point: the canvas position plus the canvas's place in the page. */
async function clickWorld(page: Page, p: [number, number, number]): Promise<void> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  const c = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.project(q), p);
  await page.mouse.move(box.x + c.x, box.y + c.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function bodyVolumes(page: Page): Promise<number[]> {
  return page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies()).map((b) => b.volume));
}

/** The body's volume is read from its mesh, so it is compared within 0.1 %, as the holes spec does. */
async function expectVolume(page: Page, expected: number): Promise<void> {
  await expect
    .poll(async () => {
      const v = (await bodyVolumes(page))[0] ?? 0;
      return Math.abs(v - expected) / expected;
    })
    .toBeLessThan(0.001);
}

async function waitIdle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.modelling().busy)).toBe(false);
}

/** A 60 x 60 mm block from a rectangle on the Top plane, extruded 10 mm with real clicks. */
async function makeBlock(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -30 });
  await clickPlane(page, { x: 30, y: 30 });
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

/** One point at (-12, -4) on the Top plane, drawn with the Point tool. */
async function makePointSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('p');
  await clickPlane(page, { x: -12, y: -4 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

/** One M5 normal hole at the point, from the 3D view, then the dialog closes. */
async function makeHole(page: Page): Promise<void> {
  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  await clickWorld(page, [-12, -4, 0]);
  await expect(page.getByTestId('hole-points-count')).toHaveText('(1 picked)');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

test('a linear pattern of one hole, count 3 at 12 mm: 60 x 60 x 10 - 3 x pi x 2.75^2 x 10 mm3', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketch(page);
  await makeHole(page);
  await await expectVolume(page, BLOCK_VOLUME - HOLE_VOLUME);

  // The split button's main part is Linear, the default method.
  await page.getByTestId('new-pattern').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('field-pattern-method')).toHaveValue('linear');
  // The hole is ticked from the list: its row is the one feature this part has to repeat.
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-axis-choice').selectOption('X');
  await page.getByTestId('field-count').fill('3');
  await page.getByTestId('field-spacing').fill('12 mm');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await page.screenshot({ path: SHOTS + 'pattern-linear-dark.png' });

  // The dialog is on the screen: its box is inside the 1280 x 800 window.
  const box = await dialog.boundingBox();
  expect(box && box.y >= 0 && box.x >= 0 && box.y + box.height <= 800 && box.x + box.width <= 1280).toBe(true);

  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  // Three holes in all: the one made and two copies at 0 and 12 mm along X.
  await await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);

  // One undo step removes the pattern and leaves the single hole.
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await await expectVolume(page, BLOCK_VOLUME - HOLE_VOLUME);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  await await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);
  expect(errors).toEqual([]);
});

test('a circular pattern of one hole around Z, 6 edited to 8: 60 x 60 x 10 - 8 x pi x 2.75^2 x 10 mm3', async ({ page }) => {
  const errors = await open(page, 'light');
  await makeBlock(page);
  await makePointSketch(page);
  await makeHole(page);

  // The split arrow lists the methods; Circular is chosen from it with a real click.
  await page.getByTestId('new-pattern-menu').click();
  await page.getByTestId('new-pattern-circular').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('field-pattern-method')).toHaveValue('circular');
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-axis-choice').selectOption('Z');
  await page.getByTestId('field-count').fill('6');
  await expect(page.getByTestId('field-full-circle')).toBeChecked();
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await page.screenshot({ path: SHOTS + 'pattern-circular-light.png' });
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await await expectVolume(page, BLOCK_VOLUME - 6 * HOLE_VOLUME);

  // Double-click the pattern in the tree to edit it: the stored count is shown, and 8 replaces it.
  const row = page.locator('[data-testid^="feature-select-pattern_"]').first();
  await row.dblclick();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('field-count')).toHaveValue('6');
  await page.getByTestId('field-count').fill('8');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await await expectVolume(page, BLOCK_VOLUME - 8 * HOLE_VOLUME);

  // The edit is one undo step: undo brings back the six.
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await await expectVolume(page, BLOCK_VOLUME - 6 * HOLE_VOLUME);
  expect(errors).toEqual([]);
});

test('a count of one says why it is refused beside the field; Cancel leaves the model as it was', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketch(page);
  await makeHole(page);
  const before = (await bodyVolumes(page))[0];

  await page.getByTestId('new-pattern').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-axis-choice').selectOption('X');
  await page.getByTestId('field-count').fill('1');
  // Field errors are said once OK is tried, as in the other dialogs; the sentence sits beside the count.
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByText('Use a whole number of copies, 2 or more')).toBeVisible();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  expect(Math.abs((await bodyVolumes(page))[0]! - before!) / before!).toBeLessThan(0.001);
  expect(errors).toEqual([]);
});

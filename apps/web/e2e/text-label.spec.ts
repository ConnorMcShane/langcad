// A label from an empty part with real clicks and keys: Sketch, Top, the Text tool, a word, Finish, Extrude.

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
const SHOTS = 'test-results/shots/text/';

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
    if (!window.sessionStorage.getItem('text-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('text-init', '1');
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

test('a word typed in a sketch and extruded gives its letters, each as high as a capital says', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('.viewport-empty')).toContainText('Choose Sketch in the toolbar');

  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settle(page);

  await page.getByTestId('sketch-group-line-menu').click();
  await page.getByRole('menuitemradio', { name: /^Text/ }).click();
  await clickSketchPlane(page, { x: -10, y: 0 });
  await page.keyboard.type('Hi 8');
  await page.keyboard.press('Tab');
  await page.keyboard.type('12');
  await page.screenshot({ path: SHOTS + 'typing.png' });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + 'sketch.png' });
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  // Every letter is chosen, and the two holes of the 8 are not: H, the two parts of the i, and the 8.
  await expect(page.locator('input[data-testid^="region-sk_"]')).toHaveCount(6);
  await expect(page.locator('input[data-testid^="region-sk_"]:checked')).toHaveCount(4);
  await page.getByTestId('field-distance').fill('2 mm');
  await page.screenshot({ path: SHOTS + 'dialog.png' });
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as LocalWindow).__sketchStudio.bodies()).length)).toBe(1);
  const body = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!);
  expect(body.bounds.max[2]! - body.bounds.min[2]!).toBeCloseTo(2, 3);
  // Letters 12 mm high, from the H on the left to the 8 on the right.
  expect(body.bounds.max[1]! - body.bounds.min[1]!).toBeGreaterThan(11.9);
  expect(body.bounds.max[1]! - body.bounds.min[1]!).toBeLessThan(12.9);
  expect(body.bounds.min[0]!).toBeCloseTo(-10, 0);
  expect(body.bounds.max[0]! - body.bounds.min[0]!).toBeGreaterThan(24);
  expect(body.bounds.max[0]! - body.bounds.min[0]!).toBeLessThan(33);
  await settle(page);
  await page.screenshot({ path: SHOTS + 'label.png' });
  expect(errors).toEqual([]);
});

test('a text that is placed gets other words and another height from the boxes that a click on it shows', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settle(page);
  await page.getByTestId('sketch-group-line-menu').click();
  await page.getByRole('menuitemradio', { name: /^Text/ }).click();
  await clickSketchPlane(page, { x: -10, y: 0 });
  await page.keyboard.type('HI');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');

  // On the left side of the H, halfway up.
  await clickSketchPlane(page, { x: -9.1, y: 5 });
  const [words, height] = [page.getByLabel('Text value'), page.getByLabel('Text height')];
  await expect(words).toHaveValue('HI');
  await expect(height).toHaveValue('10');
  await words.fill('LOW');
  await words.press('Enter');
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await height.fill('6');
  await height.press('Enter');
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await page.screenshot({ path: SHOTS + 'edited.png' });
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Text rotation')).toBeFocused();
  // With its middle at the point, it moves half its width to the left.
  await page.getByLabel('Text alignment').selectOption('center');
  await expect(page.getByLabel('Text alignment')).toHaveValue('center');
  await page.screenshot({ path: SHOTS + 'centred.png' });
  await page.getByTestId('undo-button').click();
  await expect(page.getByLabel('Text alignment')).toHaveValue('left');
  await page.getByLabel('Text height').focus();
  // A height that is no size is refused, and the box goes back to the one the text has.
  await height.fill('0');
  await height.press('Enter');
  await expect(height).toHaveValue('6');
  await expect(words).toHaveValue('LOW');
  await expect(page.getByTestId('sketch-message')).toContainText('Height must be positive');
  // One step for each change: undo gives the height back, then the words.
  await words.blur();
  await height.blur();
  await page.getByTestId('undo-button').click();
  await expect(height).toHaveValue('10');
  await page.getByTestId('undo-button').click();
  await expect(words).toHaveValue('HI');
  await page.getByTestId('redo-button').click();
  await page.getByTestId('redo-button').click();
  await expect(height).toHaveValue('6');

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await page.getByTestId('field-distance').fill('2 mm');
  await page.getByTestId('dialog-ok').click();
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as LocalWindow).__sketchStudio.bodies()).length)).toBe(1);
  const body = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!);
  expect(body.bounds.max[1]! - body.bounds.min[1]!).toBeGreaterThan(5.9);
  expect(body.bounds.max[1]! - body.bounds.min[1]!).toBeLessThan(6.6);
  expect(errors).toEqual([]);
});

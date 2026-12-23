// P3-08: regions of finished sketches are chosen by clicking them in the 3D view. Real mouse input throughout.
import { expect, test, type Page } from '@playwright/test';


type Pt = { x: number; y: number };
type Hook = {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
  __sketchStudio: { viewport(): { animating: boolean }; project(p: [number, number, number]): Pt; bodies(): Record<string, { volume: number }> };
};

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__sketchStudio.viewport().animating)).toBe(false);
}
/** A top-plane point in page pixels: the viewport canvas, projected. Works with no sketch open. */
async function worldPx(page: Page, p: Pt): Promise<Pt> {
  const canvas = await page.getByTestId('viewport-canvas').boundingBox();
  const c = await page.evaluate((q) => (window as unknown as Hook).__sketchStudio.project([q.x, q.y, 0]), p);
  return { x: canvas!.x + c.x, y: canvas!.y + c.y };
}
async function clickWorld(page: Page, p: Pt): Promise<void> {
  const px = await worldPx(page, p);
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}
async function clickSketchPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hook).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('sketch not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}
async function openApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('regions-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('regions-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}
async function startTopSketch(page: Page): Promise<void> {
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await page.getByTestId('sketch-start').click();
  await settle(page);
}
async function rectangle(page: Page, from: Pt, to: Pt): Promise<void> {
  await page.keyboard.press('r');
  await clickSketchPlane(page, from);
  await clickSketchPlane(page, to);
  await page.keyboard.press('Escape');
}
async function circle(page: Page, centre: Pt, edge: Pt): Promise<void> {
  await page.keyboard.press('c');
  await clickSketchPlane(page, centre);
  await clickSketchPlane(page, edge);
  await page.keyboard.press('Escape');
}
async function finishAndOpenExtrude(page: Page): Promise<void> {
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
}
const regionBoxes = (page: Page) => page.locator('input[data-testid^="region-sk_"]');

test.describe('finished sketch regions', () => {
  test('a plate with a hole: the outer region is chosen at once, with its hole open, and no error shows', async ({ page }) => {
    await openApp(page);
    await startTopSketch(page);
    await rectangle(page, { x: -30, y: -20 }, { x: 30, y: 20 });
    await circle(page, { x: 0, y: 0 }, { x: 5, y: 0 });
    await finishAndOpenExtrude(page);
    await expect(regionBoxes(page)).toHaveCount(2);
    const outer = page.locator('.region-list li', { hasText: '1 hole' }).locator('input');
    await expect(outer).toBeChecked();
    await expect(page.locator('#profile-error')).toHaveCount(0);
    await expect(page.locator('.region-list')).toContainText('1 hole left open');
    await page.screenshot({ path: '/private/tmp/claude-501/s/468759476169/scratchpad/p308/plate-dialog-dark.png' });
    await page.getByTestId('field-distance').fill('10 mm');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    const volume = await page.evaluate(() => Object.values((window as unknown as Hook).__sketchStudio.bodies())[0]?.volume ?? 0);
    const exact = (60 * 40 - Math.PI * 25) * 10;
    expect(Math.abs(volume - exact) / exact).toBeLessThan(0.001);
  });

  test('two separate rectangles: nothing is chosen, and clicks in the view choose and remove regions', async ({ page }) => {
    await openApp(page);
    await startTopSketch(page);
    await rectangle(page, { x: -60, y: -20 }, { x: -20, y: 20 });
    await rectangle(page, { x: 20, y: -20 }, { x: 60, y: 20 });
    await finishAndOpenExtrude(page);
    await expect(regionBoxes(page)).toHaveCount(2);
    await expect(regionBoxes(page).nth(0)).not.toBeChecked();
    await expect(regionBoxes(page).nth(1)).not.toBeChecked();
    await clickWorld(page, { x: -25, y: 0 });
    await expect(regionBoxes(page).nth(0)).toBeChecked();
    await clickWorld(page, { x: 40, y: 0 });
    await expect(regionBoxes(page).nth(1)).toBeChecked();
    await clickWorld(page, { x: -25, y: 0 });
    await expect(regionBoxes(page).nth(0)).not.toBeChecked();
    await expect(regionBoxes(page).nth(1)).toBeChecked();
  });

  test('an open profile has no region: the dialog says so, and an attempt shows why', async ({ page }) => {
    await openApp(page);
    await startTopSketch(page);
    await page.keyboard.press('l');
    await clickSketchPlane(page, { x: -30, y: -20 });
    await clickSketchPlane(page, { x: 30, y: -20 });
    await page.keyboard.press('Escape');
    await finishAndOpenExtrude(page);
    await expect(page.locator('#profile-error')).toHaveCount(0);
    await expect(page.getByTestId('profile-empty')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await page.screenshot({ path: '/private/tmp/claude-501/s/468759476169/scratchpad/p308/open-profile-after-ok.png' });
    await expect(page.locator('#profile-error')).toBeVisible();
  });

  test('the row eye button hides a finished sketch from the view and shows it again', async ({ page }) => {
    await openApp(page);
    await startTopSketch(page);
    await rectangle(page, { x: -30, y: -20 }, { x: 30, y: 20 });
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    const count = () => page.evaluate(() => (window as unknown as { __finishedSketches: { count(): number } }).__finishedSketches.count());
    await expect.poll(count).toBe(1);
    const eye = page.locator('[data-testid^="sketch-visible-"]');
    await eye.click();
    await expect.poll(count).toBe(0);
    // The drawn overlay is empty too, not only the store: the sketch's lines and fill are gone from the scene.
    await expect.poll(() => page.evaluate(() => (window as unknown as { __finishedSketchGroup?: { children(): number } }).__finishedSketchGroup?.children())).toBe(0);
    await eye.click();
    await expect.poll(count).toBe(1);
  });

  test('selecting a sketch row highlights it in the view; a hidden sketch is not drawn, even while its row is selected', async ({ page }) => {
    await openApp(page);
    await startTopSketch(page);
    await rectangle(page, { x: -30, y: -20 }, { x: 30, y: 20 });
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    const probe = () => page.evaluate(() => (window as unknown as { __finishedSketches: { selected(): string | null } }).__finishedSketches.selected());
    const row = page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' });
    const id = ((await row.getAttribute('data-testid')) ?? '').replace('feature-select-', '');
    await expect.poll(probe).toBe(id);

    // A row selected in the list is highlighted in the view, so the probe names it.
    await row.click();
    await expect.poll(probe).toBe(id);

    // Hide it: nothing is drawn for it, even though its row stays selected.
    const eye = page.locator('[data-testid^="sketch-visible-"]');
    await eye.click();
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __finishedSketchGroup?: { children(): number } }).__finishedSketchGroup?.children())).toBe(0);
    await page.screenshot({ path: '/private/tmp/claude-501/s/468759476169/scratchpad/p308/hidden-nothing-selected.png' });
  });
});

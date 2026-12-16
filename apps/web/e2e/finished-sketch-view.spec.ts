// P3-08: a finished sketch is drawn in the 3D view, and its regions are picked by clicking them.
import { expect, test, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
type Hook = { __sketchMode: { planeToPixel(p: Pt): Pt | null }; __sketchStudio: { viewport(): { animating: boolean } } };

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__sketchStudio.viewport().animating)).toBe(false);
}
async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hook).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('sketch not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}
async function openApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('fsv-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('fsv-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}
async function sketchRectangle(page: Page, from: Pt, to: Pt): Promise<void> {
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await page.getByTestId('sketch-start').click();
  await settle(page);
  await page.keyboard.press('r');
  await clickPlane(page, from);
  await clickPlane(page, to);
  await page.keyboard.press('Escape');
}

test('a finished sketch is drawn in the 3D view, and the sketch layer is gone', async ({ page }) => {
  await openApp(page);
  await sketchRectangle(page, { x: -30, y: -20 }, { x: 30, y: 20 });
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  const drawn = await page.evaluate(() => (window as unknown as { __finishedSketches?: { count(): number } }).__finishedSketches?.count() ?? -1);
  expect(drawn).toBeGreaterThan(0);
  await page.screenshot({ path: '/private/tmp/claude-501/s/468759476169/scratchpad/p308/finished-view.png' });
});

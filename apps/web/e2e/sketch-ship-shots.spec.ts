// Screenshots of the P3-02 path at 1440 px, for the ship review: part, plane choice, sizes, finished sketch, extruded solid.
import { expect, test, type Page } from '@playwright/test';

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p302/ship';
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

test('ship screenshots at 1440 by 900', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('ship-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('ship-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  await page.screenshot({ path: `${SHOTS}/1-part.png` });

  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.screenshot({ path: `${SHOTS}/2-plane-choice.png` });
  await page.keyboard.press('Escape');
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await page.getByTestId('sketch-start').click();
  await settle(page);

  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: -20 });
  await clickPlane(page, { x: 0, y: -30 });
  await page.keyboard.type('60');
  await page.keyboard.press('Enter');
  await expect(page.locator('.sk-dim').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/3-sizes.png` });

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/4-finished.png` });

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  const region = page.locator('input[data-testid^="region-sk_"]').first();
  if (!(await region.isChecked())) await region.check();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  // The note about the new sketch clears once the sketch is used by a feature.
  await expect(page.getByTestId('viewport-notice')).toHaveCount(0);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/5-extruded.png` });
});

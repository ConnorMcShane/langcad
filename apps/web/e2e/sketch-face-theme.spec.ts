// P3-07b in the light theme: a block, then a sketch on its top face. The part is quieter but readable, and the face is
// clearly the one being drawn on. Screenshot only, with the sketch box and the face checked.

import { expect, test, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
interface LocalWindow {
  __sketchMode: { planeToPixel(p: Pt): Pt | null; frame(): { normal: V3 } | null };
  __sketchStudio: { viewport(): { animating: boolean }; project(p: V3): Pt };
}

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p307b/';

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
}

async function click(page: Page, px: Pt): Promise<void> {
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await click(page, px);
}

test('a face sketch in the light theme: the part stays readable and the face is clear', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('face-theme-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'light' }, version: 0 }));
      window.sessionStorage.setItem('face-theme-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();

  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await settle(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await settle(page);

  await page.getByTestId('sketch-start').click();
  await settle(page);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  const c = await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.project([-20, 10, 10]));
  await click(page, { x: box!.x + c.x, y: box!.y + c.y });
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  await settle(page);
  await page.screenshot({ path: SHOTS + 'light-top-face.png' });
});

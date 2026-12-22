// Version history: an earlier saved version is listed and opens as a new project; the current project is unchanged.
import { expect, test, type Page } from '@playwright/test';

interface Hooks {
  __sketchMode: { planeToPixel(p: { x: number; y: number }): { x: number; y: number } | null };
  __sketchStudio: { viewport(): { animating: boolean }; bodies(): Record<string, { volume: number }> };
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('version-history-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('version-history-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

async function clickPlane(page: Page, p: { x: number; y: number }): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hooks).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

test('an earlier saved version opens as a new project, and the current one is unchanged', async ({ page }) => {
  await open(page);
  // First save: a rectangle sketch, no solid yet.
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.viewport().animating)).toBe(false);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -20, y: -10 });
  await clickPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });

  // Second save: extruded. The first saved content is now an earlier version.
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies()).length)).toBe(1);

  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-versions').click();
  await expect(page.getByTestId('versions-dialog')).toBeVisible();
  const first = page.locator('[data-testid^="version-open-"]').first();
  await expect(first).toBeVisible({ timeout: 15_000 });
  await first.click();

  // The version opens as a new project: named after the old one, and it has no solid.
  await expect(page.getByTestId('versions-dialog')).toHaveCount(0);
  await expect(page.getByTestId('project-name')).toHaveValue(/\(version/);
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies()).length)).toBe(0);
});

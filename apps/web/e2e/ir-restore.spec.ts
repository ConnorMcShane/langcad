// R7: an earlier model revision from the saved file opens as a new project. The supported changes between the current
// model and that revision are applied to the current document (the same rule as opening a file with IR text).
import { expect, test, type Page } from '@playwright/test';

interface Hooks {
  __sketchMode: { planeToPixel(p: { x: number; y: number }): { x: number; y: number } | null };
  __sketchStudio: { viewport(): { animating: boolean }; bodies(): Record<string, { volume: number }> };
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('ir-restore-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('ir-restore-init', '1');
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

test('an earlier model revision opens as a new project with its 5 mm depth; the current model is unchanged', async ({ page }) => {
  await open(page);
  await page.getByTestId('param-add-toggle').click();
  await page.getByTestId('param-new-name').fill('depth');
  await page.getByTestId('param-new-expr').fill('5 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-row-depth')).toBeVisible();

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
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('depth');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });

  // The depth changes to 7 mm and is saved: the 5 mm model becomes an earlier revision.
  await page.getByTestId('param-expr-depth').fill('7 mm');
  await page.getByTestId('param-expr-depth').press('Enter');
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies()).map((b) => Math.round(b.volume)))).toEqual([5600]);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });

  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-versions').click();
  await expect(page.getByTestId('versions-dialog')).toBeVisible();
  await expect(page.getByTestId('ir-open-0')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('ir-open-0').click();

  await expect(page.getByTestId('versions-dialog')).toHaveCount(0);
  await expect(page.getByTestId('project-name')).toHaveValue(/\(restored\)/);
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies()).map((b) => Math.round(b.volume)))).toEqual([4000]);
});

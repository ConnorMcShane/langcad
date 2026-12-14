import { expect, test } from '@playwright/test';
import { WORKSPACE_STORAGE_KEY } from '../../../packages/config/src/index';

test.describe('shell fixes', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('e2e-shell-cleared')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('e2e-shell-cleared', '1');
      }
    });
  });

  test('the top-bar tooltip at the window edge stays inside the window', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    const button = page.getByTestId('help-button');
    await button.hover();
    const tip = button.locator('xpath=ancestor::span[contains(@class,"tip-host")]/span[@role="tooltip"]');
    const box = await tip.boundingBox();
    const width = page.viewportSize()!.width;
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(box!.x).toBeGreaterThanOrEqual(0);
  });

  test('the light theme is saved and applied, so the per-theme palette is the one in use', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const stored = await page.evaluate((key) => window.localStorage.getItem(key), WORKSPACE_STORAGE_KEY);
    expect(JSON.parse(stored ?? '{}').state.theme).toBe('light');
  });

  test('the main app shows an empty part and no sample bodies', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    await expect(page.locator('.viewport-empty')).toContainText('Empty part');
    const bodies = await page.evaluate(
      () => (window as unknown as { __sketchStudio: { viewport(): { bodies: unknown[] } } }).__sketchStudio.viewport().bodies,
    );
    expect(bodies).toEqual([]);
  });
});

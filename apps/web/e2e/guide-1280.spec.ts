// REL-01: the user guide and the Licences page at 1280 px, with real clicks and keys. The guide opens from the top bar,
// searches, shows a tool page, shows the Licences page, and closes with Escape.

import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, width = 1280): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('rel-01-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('rel-01-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

test.describe('user guide at 1280 px', () => {
  test('opens from the guide button beside the shortcut help button', async ({ page }) => {
    await open(page);
    const guide = page.getByTestId('guide-button');
    const help = page.getByTestId('help-button');
    const g = await guide.boundingBox();
    const h = await help.boundingBox();
    expect(g && h).toBeTruthy();
    // The guide button sits directly beside the ? button, on the same row.
    expect(Math.abs(g!.y - h!.y)).toBeLessThan(4);
    expect(g!.x + g!.width).toBeLessThanOrEqual(h!.x + 1);
    await guide.click();
    await expect(page.getByTestId('guide-dialog')).toBeVisible();
    await expect(page.getByTestId('guide-page').getByRole('heading', { level: 2, name: 'Welcome' })).toBeVisible();
  });

  test('search finds a tool and shows its page', async ({ page }) => {
    await open(page);
    await page.getByTestId('guide-button').click();
    await page.getByTestId('guide-search').fill('bevel');
    await page.getByTestId('guide-nav-tools-part-chamfer').click();
    await expect(page.getByTestId('guide-page').getByRole('heading', { level: 2, name: 'Chamfer' })).toBeVisible();
    await expect(page.getByTestId('guide-page')).toContainText('straight bevel');
  });

  test('search with no match says so', async ({ page }) => {
    await open(page);
    await page.getByTestId('guide-button').click();
    await page.getByTestId('guide-search').fill('qqzzxxnothing');
    await expect(page.getByTestId('guide-dialog')).toContainText('No pages found');
  });

  test('the Licences page lists the packages with their licence texts', async ({ page }) => {
    await open(page);
    await page.getByTestId('guide-button').click();
    await page.getByTestId('guide-nav-licences').click();
    const licences = page.getByTestId('licences-page');
    await expect(licences).toBeVisible();
    await expect(licences.getByRole('heading', { name: 'Licences' })).toBeVisible();
    await expect(licences).toContainText('has under the MIT licence');
    await expect(page.locator('.licence-item').first()).toBeVisible();
    expect(await page.locator('.licence-item').count()).toBeGreaterThan(10);
    // Opening one shows its licence text, in a preformatted block.
    const react = page.locator('.licence-item', { hasText: 'react 19.3.1' }).first();
    await react.locator('summary').click();
    await expect(react.locator('pre').first()).toContainText('MIT');
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('Escape closes the guide, and the shortcut sheet opens it again', async ({ page }) => {
    await open(page);
    await page.getByTestId('guide-button').click();
    await expect(page.getByTestId('guide-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('guide-dialog')).toHaveCount(0);

    await page.keyboard.press('?');
    await expect(page.getByTestId('shortcuts-dialog')).toBeVisible();
    await page.getByTestId('shortcuts-guide').click();
    await expect(page.getByTestId('shortcuts-dialog')).toHaveCount(0);
    await expect(page.getByTestId('guide-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('guide-dialog')).toHaveCount(0);
  });

  test('the search box and the page list take the keyboard', async ({ page }) => {
    await open(page);
    await page.getByTestId('guide-button').click();
    await expect(page.getByTestId('guide-close')).toBeFocused();
    await page.getByTestId('guide-search').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('guide-page').getByRole('heading', { level: 2 })).not.toHaveText('Welcome');
  });

  test('the dialog fits the window, and nothing in it runs off sideways', async ({ page }) => {
    await open(page);
    await page.getByTestId('guide-button').click();
    const box = await page.getByTestId('guide-dialog').boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(1280);
    // The guide's own panes do not scroll sideways. (The command toolbar at this width is wider than the window: it was
    // so before the guide, and is reported separately.)
    const sideways = await page.evaluate(() => {
      const els = [document.querySelector('[data-testid="guide-dialog"]'), document.querySelector('[data-testid="guide-page"]'), document.querySelector('.guide-nav')];
      return els.map((el) => (el instanceof HTMLElement ? el.scrollWidth - el.clientWidth : 0));
    });
    expect(sideways.every((n) => n <= 0)).toBe(true);
  });

  test('reads in the light theme too', async ({ page }) => {
    await open(page);
    await page.getByTestId('theme-toggle').click();
    await page.getByTestId('guide-button').click();
    await expect(page.getByTestId('guide-page')).toBeVisible();
    await expect(page.getByTestId('guide-page')).toContainText('Your first part');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
  });
});

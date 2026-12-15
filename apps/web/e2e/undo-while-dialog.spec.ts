// Undo and redo say why they did nothing: with a feature dialog open, and with nothing to undo.

import { expect, test, type Page } from '@playwright/test';

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
}

async function blurActive(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

test.describe('undo while a dialog is open', () => {
  test('undo with a feature dialog open says so, and the dialog stays open', async ({ page }) => {
    await open(page);
    await page.getByTestId('sample-part').click();
    await expect(page.getByTestId('feature-row-f1')).toBeVisible();
    await page.getByTestId('new-fillet').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await blurActive(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('viewport-notice')).toContainText('Undo is not available while a feature dialog is open');
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
  });

  test('undo with nothing to undo says so', async ({ page }) => {
    await open(page);
    await blurActive(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByTestId('viewport-notice')).toContainText('Nothing to undo.');
  });
});

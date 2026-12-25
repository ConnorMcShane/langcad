// A narrow window: nothing scrolls sideways, every button of the Program bar can be clicked, and one side panel is open at a time.
import { expect, test } from '@playwright/test';

test('a narrow window keeps every button in reach', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 760 });
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  const pane = page.getByTestId('program-pane');
  const hideLeft = page.getByRole('button', { name: 'Hide feature panel' });
  const hideRight = page.getByRole('button', { name: 'Hide assistant and properties' });
  await expect(hideRight).toBeVisible();
  for (const width of [1024, 720, 690, 500]) {
    await page.setViewportSize({ width, height: 760 });
    await page.getByTestId('program-toggle').click();
    for (const name of ['Copy AI guide', 'Open…', 'Download']) await pane.getByRole('button', { name }).click({ trial: true });
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click({ trial: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole('button', { name: 'Close the program' }).click();
    await expect(pane).toHaveCount(0);
  }
  await expect(hideRight).toHaveCount(0);
  await page.getByRole('button', { name: 'Show assistant and properties' }).click();
  await expect(hideRight).toBeVisible();
  await expect(hideLeft).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 760 });
  await expect(hideLeft).toBeVisible();
  await expect(hideRight).toBeVisible();
});

// Colour, material and weight of a part, from the Properties panel.
import { expect, test, type Page } from '@playwright/test';

const colours = (page: Page): Promise<(string | null)[]> => page.evaluate(() => Object.values((window as unknown as { __sketchStudio: { bodies: () => Record<string, { color: string | null }> } }).__sketchStudio.bodies()).map((b) => b.color));

test('a part gets a material and a colour, its weight is shown, and undo takes the colour back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sample part' }).click();
  await page.locator('[data-testid^="body-select-"]').first().click({ button: 'right' });
  await page.getByTestId('part-menu-look').click();
  await page.getByTestId('part-material').selectOption('steel');
  await expect(page.getByText('Weight', { exact: true })).toBeVisible();
  await expect.poll(() => colours(page)).toEqual(['#8f979f']);
  await page.getByTestId('part-colour-orange').click();
  await expect.poll(() => colours(page)).toEqual(['#ea7f2e']);
  await expect(page.getByTestId('part-colour-orange')).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: process.env.LOOK_SHOT ?? 'test-results/part-look.png' });
  await page.getByTestId('undo-button').click();
  await expect.poll(() => colours(page)).toEqual(['#8f979f']);
  await page.getByTestId('part-material').selectOption('');
  await expect.poll(() => colours(page)).toEqual([null]);
  await expect(page.getByText('Weight', { exact: true })).toHaveCount(0);
});

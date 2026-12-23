// P8-00 design variants: a variant overlays changed parameter values on the base. Editing in a variant leaves the base alone.
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('param-variants-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('param-variants-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
}

test('a variant changes a value without touching the base; switching back shows the base', async ({ page }) => {
  await open(page);
  await page.getByTestId('param-add-toggle').click();
  await page.getByTestId('param-new-name').fill('wall');
  await page.getByTestId('param-new-expr').fill('10 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-row-wall')).toBeVisible();

  await page.getByTestId('variant-new-toggle').click();
  await page.getByTestId('variant-new-name').fill('Tall');
  await page.getByTestId('variant-new-submit').click();
  await expect(page.getByTestId('variant-note')).toBeVisible();
  await expect(page.getByTestId('variant-select')).toHaveValue(/variant-tall/);

  await page.getByTestId('param-expr-wall').fill('25 mm');
  await page.getByTestId('param-expr-wall').press('Enter');
  await expect(page.getByTestId('param-value-wall')).toHaveText('25 mm');

  // Back to the base: the wall is 10 mm again, and the variant still holds 25 mm.
  await page.getByTestId('variant-select').selectOption('default');
  await expect(page.getByTestId('variant-note')).toHaveCount(0);
  await expect(page.getByTestId('param-expr-wall')).toHaveValue('10 mm');
  await expect(page.getByTestId('param-value-wall')).toHaveText('10 mm');
  await page.getByTestId('variant-select').selectOption({ label: 'Tall' });
  await expect(page.getByTestId('param-value-wall')).toHaveText('25 mm');
});

test('a variant name that is already used is refused in the bar', async ({ page }) => {
  await open(page);
  // Variants are offered once there is a parameter for them to change.
  await expect(page.getByTestId('variant-new-toggle')).toHaveCount(0);
  await page.getByTestId('param-add-toggle').click();
  await page.getByTestId('param-new-name').fill('wall');
  await page.getByTestId('param-new-expr').fill('10 mm');
  await page.getByTestId('param-add').click();
  await page.getByTestId('variant-new-toggle').click();
  await page.getByTestId('variant-new-name').fill('Tall');
  await page.getByTestId('variant-new-submit').click();
  // A successful add closes the form; open it again for the second name.
  await expect(page.getByTestId('variant-new-name')).toHaveCount(0);
  await page.getByTestId('variant-new-toggle').click();
  await page.getByTestId('variant-new-name').fill('tall');
  await page.getByTestId('variant-new-submit').click();
  await expect(page.getByTestId('variant-error')).toContainText('already exists');
});

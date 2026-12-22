// P8-00 sliders: a parameter with limits gets a slider. Its limits are set from the row's menu; moving the slider
// sets the parameter's value (one undo step, replacing its expression).
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('param-slider-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('param-slider-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
}

test('a parameter with limits gets a slider; moving it sets the value', async ({ page }) => {
  await open(page);
  await page.getByTestId('param-add-toggle').click();
  await page.getByTestId('param-new-name').fill('wall');
  await page.getByTestId('param-new-expr').fill('10 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-row-wall')).toBeVisible();

  // No slider until the limits are set.
  await expect(page.getByTestId('param-slider-wall')).toHaveCount(0);
  await page.getByTestId('param-row-wall').click({ button: 'right' });
  await page.getByTestId('menu-param-limits-wall').click();
  await page.getByTestId('param-limit-min-wall').fill('1');
  await page.getByTestId('param-limit-max-wall').fill('20');
  await page.getByTestId('param-limit-step-wall').fill('1');
  await page.getByTestId('param-limits-save-wall').click();
  await expect(page.getByTestId('param-limits-wall')).toHaveCount(0);

  const slider = page.getByTestId('param-slider-wall');
  await expect(slider).toHaveAttribute('min', '1');
  await expect(slider).toHaveAttribute('max', '20');
  await slider.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.up('ArrowRight');
  await expect(page.getByTestId('param-expr-wall')).toHaveValue('15 mm');
  await expect(page.getByTestId('param-value-wall')).toHaveText('15 mm');
});

test('limits must have a minimum below the maximum; the refusal stays in the row', async ({ page }) => {
  await open(page);
  await page.getByTestId('param-add-toggle').click();
  await page.getByTestId('param-new-name').fill('depth');
  await page.getByTestId('param-new-expr').fill('10 mm');
  await page.getByTestId('param-add').click();
  await page.getByTestId('param-row-depth').click({ button: 'right' });
  await page.getByTestId('menu-param-limits-depth').click();
  await page.getByTestId('param-limit-min-depth').fill('5');
  await page.getByTestId('param-limit-max-depth').fill('5');
  await page.getByTestId('param-limits-save-depth').click();
  await expect(page.getByTestId('param-error-depth')).toContainText('minimum must be below the maximum');
  await expect(page.getByTestId('param-slider-depth')).toHaveCount(0);
});

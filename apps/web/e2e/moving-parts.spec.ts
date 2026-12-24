// Parts that move (ADR-022), with the real kernel: joints in the program give sliders at the foot of the view, a slider moves its part in
// the picture only, and an edit puts everything back.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const HINGED = readFileSync('packages/engine/examples/hinged-box.cad', 'utf8');
const GEARS = readFileSync('packages/engine/examples/gear-pair.cad', 'utf8');
const text = (page: Page) => page.getByTestId('program-text');

async function build(page: Page, program: string): Promise<void> {
  await text(page).fill(program);
  await text(page).press('ControlOrMeta+Enter');
  await expect(page.getByTestId('motion-bar')).toBeVisible({ timeout: 60_000 });
}

test('a hinge opens the lid in the view, and the model stays as it is', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, HINGED);
  const lid = page.getByTestId('motion-lid_hinge');
  const value = page.getByTestId('motion-value-lid_hinge');
  await expect(value).toHaveText('0°');
  const view = page.locator('.viewport-host canvas');
  const closed = await view.screenshot();
  await lid.focus();
  await lid.press('Home');
  await expect(value).toHaveText('-110°');
  await expect.poll(async () => (await view.screenshot()).equals(closed)).toBe(false);
  await expect(text(page)).toHaveValue(HINGED);
  await page.getByTestId('motion-reset').click();
  await expect(value).toHaveText('0°');

  // Playing moves it by itself until it is stopped.
  await page.getByTestId('motion-play-lid_hinge').click();
  await expect(value).not.toHaveText('0°');
  await page.getByTestId('motion-play-lid_hinge').click();
  const stopped = await value.textContent();
  await page.waitForTimeout(200);
  await expect(value).toHaveText(stopped!);

  // Another model with other joints: the bar follows, and starts at rest.
  await build(page, GEARS);
  await expect(page.getByTestId('motion-value-drive')).toHaveText('0°', { timeout: 60_000 });
  await expect(page.getByTestId('motion-lid_hinge')).toHaveCount(0);
  expect(errors).toEqual([]);
});

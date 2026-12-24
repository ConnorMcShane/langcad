// Parts that move (ADR-022), with the real kernel: joints in the program give sliders at the foot of the view, a slider moves its part in
// the picture only, and an edit puts everything back.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const HINGED = readFileSync('packages/engine/examples/hinged-box.cad', 'utf8');
const GEARS = readFileSync('packages/engine/examples/gear-pair.cad', 'utf8');
const CLAMP = readFileSync('packages/engine/examples/bolted-clamp.cad', 'utf8');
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

test('an assembly without joints comes apart in the view, and has a list of parts', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, CLAMP);
  await page.getByTestId('parts-toggle').click();
  await expect(page.getByTestId('parts-list').getByRole('row')).toHaveText(['1 ×UpperMake', '1 ×LowerMake', '2 ×M5 x 45 socket head screw, ISO 4762Buy', '2 ×M5 washer, ISO 7089Buy', '2 ×M5 nut, ISO 4032Buy']);
  await page.getByTestId('parts-toggle').click();
  // Only the part of the view above the bar, which changes by itself when a button has the focus.
  const box = (await page.locator('.viewport-host canvas').first().boundingBox())!;
  const picture = (): Promise<Buffer> => page.screenshot({ clip: { x: box.x + 80, y: box.y + 80, width: box.width - 280, height: box.height - 260 } });
  const together = await picture();
  const apart = page.getByTestId('motion-apart');
  await apart.focus();
  await apart.press('End');
  await expect(page.getByTestId('motion-apart-state')).toHaveText('100%');
  await expect.poll(async () => (await picture()).equals(together)).toBe(false);
  await page.getByTestId('motion-reset').click();
  await expect(page.getByTestId('motion-apart-state')).toHaveText('0%');
  await expect.poll(async () => (await picture()).equals(together)).toBe(true);
  await expect(text(page)).toHaveValue(CLAMP);
  expect(errors).toEqual([]);
});

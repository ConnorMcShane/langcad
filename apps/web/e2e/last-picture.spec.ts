// A design that takes seconds to build: when it is opened again, its last picture stands in the view until the part is there, and its
// sizes are known from the start.
import { expect, test } from '@playwright/test';

test('a large design shows its last picture while it is built again', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('program-file').setInputFiles('packages/engine/examples/small-synth.cad');
  await page.getByTestId('program-apply').click();
  const bodies = () => page.evaluate(() => Object.keys((window as unknown as { __sketchStudio: { bodies(): object } }).__sketchStudio.bodies()).length);
  await expect.poll(bodies, { timeout: 60_000 }).toBeGreaterThan(30);
  await page.getByTestId('program-toggle').click();
  const kept = () => page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'langcad-pictures'));
  await expect.poll(kept, { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(500);

  await page.reload();
  const picture = page.getByTestId('last-picture');
  await expect(picture).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('viewport-rebuilding')).toContainText('This is its last picture');
  await expect(page.locator('[data-testid^="param-error-"]')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/shots/last-picture.png' });
  await expect.poll(bodies, { timeout: 60_000 }).toBeGreaterThan(30);
  await expect(picture).toHaveCount(0);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: 'test-results/shots/last-picture-built.png' });
});

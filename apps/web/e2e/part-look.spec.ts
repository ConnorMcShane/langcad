// Colour, material and weight of a part, from the Properties panel.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { modelText, readZip } from '../../../packages/engine/src/files/testing';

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

test('a part that is bought is left out of the print file, and keeps its words when its colour changes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  const text = page.getByTestId('program-text');
  await text.fill(`model("Stand")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (90, 60)) }
stand = extrude(s, distance: 10 mm)
high = plane(XY, offset: 10 mm)
p = sketch(on: high) { r = rect(center: (0, 0), size: (70, 8)) }
phone = extrude(p, distance: 140 mm)
`);
  await text.press('ControlOrMeta+Enter');
  await expect(page.getByTestId('body-row-phone')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('body-select-phone').click({ button: 'right' });
  await page.getByTestId('part-menu-look').click();
  await page.getByTestId('part-bought').check();
  await expect(text).toHaveValue(/look\(phone, bought: "Phone"\)/);
  await page.getByTestId('part-colour-black').click();
  await expect(text).toHaveValue(/look\(phone, color: black, bought: "Phone"\)/);
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-export').click();
  await page.getByTestId('export-format-3mf').click();
  await expect(page.getByTestId('export-part-select')).toHaveValue('made');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  // One item stands on the plate: the stand.
  const packed = readFileSync((await download.path())!);
  expect(modelText(readZip(new Uint8Array(packed))).match(/<item /g)).toHaveLength(1);
  await page.getByRole('button', { name: 'Close export' }).click();
  await page.getByTestId('part-bought').uncheck();
  await expect(text).toHaveValue(/look\(phone, color: black\)/);
});

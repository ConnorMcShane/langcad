// The two LGPL libraries can be replaced without building the app: engines.json names another file, and the app runs with it.
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const ROOT = new URL('../../../node_modules/', import.meta.url);

async function withNames(page: Page, names: Record<string, string>): Promise<void> {
  await page.context().route('**/engines.json', (r) => r.fulfill({ json: names }));
}

test('a part is built and a sketch solved with the libraries that engines.json names', async ({ page }) => {
  await withNames(page, { geometry: 'mine/shapes.wasm', sketches: 'mine/sketches.wasm' });
  const asked: string[] = [];
  for (const [name, file] of [['shapes', 'occt-wasm/dist/occt-wasm.wasm'], ['sketches', '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm']] as const)
    await page.context().route(`**/mine/${name}.wasm`, async (r) => {
      asked.push(name);
      await r.fulfill({ contentType: 'application/wasm', body: await readFile(new URL(file, ROOT)) });
    });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sample part' }).click();
  await expect(page.locator('[data-testid^="body-select-"]').first()).toBeVisible({ timeout: 30_000 });
  expect(new Set(asked)).toEqual(new Set(['shapes', 'sketches']));
});

test('a named library that is not there is an error, not a quiet return to the other one', async ({ page }) => {
  await withNames(page, { geometry: 'mine/none.wasm' });
  await page.context().route('**/mine/none.wasm', (r) => r.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Sample part' }).click();
  await expect(page.getByText(/Rebuild failed/).first()).toBeVisible({ timeout: 30_000 });
});

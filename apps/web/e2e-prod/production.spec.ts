// The production build in a real browser. The sketch solver's worker and its WASM are served from the built files and
// load there: the sample part's sketches are solved by them, and changing the width re-solves the sketch.

import { expect, test, type Response } from '@playwright/test';

test('the sketch solver worker and its WASM load from the production build, and solve the sample part', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  const assets: Response[] = [];
  page.on('response', (res) => {
    if (/\.wasm($|\?)/.test(res.url()) || /solver\.worker-[^/]+\.js$/.test(res.url())) assets.push(res);
  });

  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await page.getByTestId('sample-part').click();
  // A healthy part shows no status line, and no feature row is in error. The solver's own evidence is below.
  await expect(page.locator('.feature-row.is-error')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByTestId('part-status')).toHaveCount(0);

  // The solver's WASM and worker were requested and served.
  const planegcs = assets.filter((r) => /planegcs.*\.wasm/.test(r.url()));
  const worker = assets.filter((r) => /solver\.worker-.*\.js$/.test(r.url()));
  expect(planegcs.length).toBeGreaterThan(0);
  expect(planegcs.every((r) => r.status() === 200)).toBe(true);
  expect(worker.length).toBeGreaterThan(0);
  expect(worker.every((r) => r.status() === 200)).toBe(true);

  // A change to the width is solved in the worker: the part is still built, and nothing is reported as failed.
  await page.getByTestId('param-expr-width').fill('50 mm');
  await page.getByTestId('param-expr-width').press('Enter');
  await expect(page.getByTestId('part-status')).toHaveCount(0);
  await expect(page.locator('.feature-row.is-error')).toHaveCount(0);
  expect(errors).toEqual([]);
});

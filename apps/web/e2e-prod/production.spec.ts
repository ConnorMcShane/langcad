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
  // A healthy part shows no status line, and no feature row is in error.
  await expect(page.locator('.feature-row.is-error')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByTestId('part-status')).toHaveCount(0);

  // The built body must exist and be 40 mm wide. The debug hook (window.__sketchStudio) is dev-only, so the body is read
  // from what the user sees: select it in the Parts list, and read its bounding box in the Properties panel.
  const bodyRow = page.locator('[data-testid^="body-select-"]');
  await expect(bodyRow).toHaveCount(1);
  await bodyRow.first().click();
  const boundingBox = page.locator('.property-row', { hasText: 'Bounding box' }).locator('dd');
  await expect(boundingBox).toHaveText(/^40(\.0+)?, /);

  // A change to the width is solved in the worker: the part is still built, nothing is reported as failed, and the body
  // is now 50 mm wide.
  await page.getByTestId('param-expr-width').fill('50 mm');
  await page.getByTestId('param-expr-width').press('Enter');
  await expect(page.getByTestId('part-status')).toHaveCount(0);
  await expect(page.locator('.feature-row.is-error')).toHaveCount(0);
  await bodyRow.first().click();
  await expect(boundingBox).toHaveText(/^50(\.0+)?, /);

  // The solver's WASM and worker were requested and served. A sketch is solved only when it changes, so the width change
  // above is what sends them to the worker.
  const planegcs = assets.filter((r) => /planegcs.*\.wasm/.test(r.url()));
  const worker = assets.filter((r) => /solver\.worker-.*\.js$/.test(r.url()));
  expect(planegcs.length).toBeGreaterThan(0);
  expect(planegcs.every((r) => r.status() === 200)).toBe(true);
  expect(worker.length).toBeGreaterThan(0);
  expect(worker.every((r) => r.status() === 200)).toBe(true);
  expect(errors).toEqual([]);
});

// Extrude up to a face (P4-05), with real clicks at 1280 x 800. The block is 60 x 60 x 10 (z 0..10, volume 36000). The square is
// 10 x 10 on Top at (2, 3): up to the top face (z 10) it is 10 x 10 x 10 = 1000 mm3, a new body that overlaps the block; with a
// 2 mm extra it is 10 x 10 x 12 = 1200 mm3. Both are checked after a save and a reload.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickPlane, clickWorld, makeBlock, open, waitIdle } from './pattern-helpers';

async function makeSquare(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: 2, y: 3 });
  await clickPlane(page, { x: 12, y: 13 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

async function saveAndReload(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
}

async function sortedVolumes(page: Page): Promise<number[]> {
  return (await bodyVolumes(page)).sort((a, b) => a - b);
}

test('a 10 x 10 square up to the top face of the block (a flat face picked in the view): a new body of 1000 mm3, the block unchanged', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  await makeSquare(page);

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-extent').selectOption('toFace');
  await expect(page.getByTestId('field-distance')).toHaveCount(0);
  await page.getByTestId('field-face-pick').click();
  await settleCamera(page);
  // The top face of the block, at z 10, in the middle of the view.
  await clickWorld(page, [0, 0, 10]);
  await expect(page.getByTestId('field-face-label')).toContainText('Face');
  await expect(page.getByTestId('field-face-pick')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(1000, 1), expect.closeTo(36000, 1)]);

  await saveAndReload(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(1000, 1), expect.closeTo(36000, 1)]);
  expect(errors).toEqual([]);
});

test('the same extrude with 2 mm beyond the face: 10 x 10 x 12 = 1200 mm3; the value survives a save and a reload', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  await makeSquare(page);

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-extent').selectOption('toFace');
  await page.getByTestId('field-face-pick').click();
  await settleCamera(page);
  await clickWorld(page, [0, 0, 10]);
  await page.getByTestId('field-offset').fill('2 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(1200, 1), expect.closeTo(36000, 1)]);

  await saveAndReload(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(1200, 1), expect.closeTo(36000, 1)]);
  expect(errors).toEqual([]);
});

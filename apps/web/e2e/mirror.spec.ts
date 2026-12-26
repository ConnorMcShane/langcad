// Mirror at 1280 x 800 with real mouse clicks. The block is 60 x 60 x 10 = 36000 mm3, and a 20 mm through hole takes
// H = pi x 10^2 x 10 = 3141.59 mm3. Each volume is worked out by hand below.
// - A hole mirrored in the origin YZ plane (x = 0): a hole at x = -16 and its copy at x = +16: 36000 - 2H = 29716.81 mm3.
// - A whole part mirrored in YZ and joined: A = block - hole(x = -16), B = block - hole(x = +16). The holes do not overlap,
//   so each hole is filled by the other side's material: A union B = 36000 mm3 (a join fills what the other side has).
// - A hole mirrored in the flat top face (z = 10): a hole only cuts material, and the copy lies above the block, so the
//   result is the block with its one hole: 36000 - H = 32858.41 mm3.
// - A whole part mirrored in the flat top face (z = 10), joined: A stacked on its mirror image, 2 x (36000 - H) = 65716.81 mm3.
// Edited to the origin XZ plane (y = 0), the copy lies on the seed: 36000 - H = 32858.41 mm3.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { BLOCK_VOLUME, clickWorld, expectVolume, holeAt, makeBlock, makePointSketchAt, open, waitIdle } from './pattern-helpers';
import { pressTool } from './support/tools';

const H = Math.PI * 10 * 10 * 10;

async function saveAndReload(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
}

async function hole(page: Page): Promise<void> {
  await makeBlock(page);
  await makePointSketchAt(page, [[-16, 0]]);
  await holeAt(page, [-16, 0, 0], { diameter: '20 mm' });
  await expectVolume(page, BLOCK_VOLUME - H);
}

test('a hole mirrored in the origin YZ plane: 36000 - 2 x pi x 10^2 x 10 mm3; saved, reloaded, edited to XZ: 36000 - H', async ({ page }) => {
  const errors = await open(page);
  await hole(page);
  await pressTool(page, 'new-mirror');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-plane').selectOption('YZ');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await expectVolume(page, BLOCK_VOLUME - 2 * H);
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 2 * H);

  await saveAndReload(page);
  await expectVolume(page, BLOCK_VOLUME - 2 * H);

  // The row has a pencil, like every step with a window.
  await expect(page.locator('[data-testid^="edit-mirror_"]')).toHaveCount(1);
  await page.locator('[data-testid^="feature-select-mirror_"]').first().dblclick();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('field-plane')).toHaveValue('YZ');
  await page.getByTestId('field-plane').selectOption('XZ');
  await expectVolume(page, BLOCK_VOLUME - H);
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - H);
  expect(errors).toEqual([]);
});

test('a whole part mirrored in the origin YZ plane and joined fills both holes: A union B = 36000 mm3', async ({ page }) => {
  const errors = await open(page);
  await hole(page);
  await pressTool(page, 'new-mirror');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('field-whole').check();
  await page.getByTestId('field-plane').selectOption('YZ');
  await expectVolume(page, BLOCK_VOLUME);
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME);
  expect(errors).toEqual([]);
});

test('a whole part mirrored in a flat top face, picked in the view: 2 x (36000 - pi x 10^2 x 10) = 65716.81 mm3', async ({ page }) => {
  const errors = await open(page);
  await hole(page);
  await pressTool(page, 'new-mirror');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('field-whole').check();
  await page.getByTestId('field-plane').selectOption('face');
  await expect(page.getByTestId('plane-pick-start')).toBeVisible();
  await settleCamera(page);
  // The top face of the block, at z = 10, away from the hole: a click on it picks the plane.
  await clickWorld(page, [10, 10, 10]);
  await expect(page.getByTestId('plane-pick-label')).not.toHaveText('Nothing picked yet.');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await expectVolume(page, 2 * (BLOCK_VOLUME - H));
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, 2 * (BLOCK_VOLUME - H));
  await saveAndReload(page);
  await expectVolume(page, 2 * (BLOCK_VOLUME - H));
  expect(errors).toEqual([]);
});

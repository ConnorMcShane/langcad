// Patterns at 1280 x 800 with real mouse clicks. A 60 x 60 mm block is extruded 10 mm from a rectangle on the Top plane.
// One M5 hole is made at a sketch point, then it is repeated. Every volume is worked out by hand in the comments: the block
// is 60 x 60 x 10 = 36000 mm3, and one M5 normal hole through 10 mm takes pi x 2.75^2 x 10 = 237.583 mm3.

import { expect, test } from '@playwright/test';
import { BLOCK_VOLUME, HOLE_VOLUME, SHOTS, bodyVolumes, expectVolume, makeBlock, makeHole, makePointSketch, open, waitIdle } from './pattern-helpers';

test('a linear pattern of one hole, count 3 at 12 mm: 60 x 60 x 10 - 3 x pi x 2.75^2 x 10 mm3', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketch(page);
  await makeHole(page);
  await expectVolume(page, BLOCK_VOLUME - HOLE_VOLUME);

  // The split button's main part is Linear, the default method.
  await page.getByTestId('new-pattern').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('field-pattern-method')).toHaveValue('linear');
  // The hole is ticked from the list: its row is the one feature this part has to repeat.
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-axis-choice').selectOption('X');
  await page.getByTestId('field-count').fill('3');
  await page.getByTestId('field-spacing').fill('12 mm');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  // The dialog opens on the result, so the copies show while it is open: each count changes the model on screen.
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);
  await page.getByTestId('field-count').fill('4');
  await expectVolume(page, BLOCK_VOLUME - 4 * HOLE_VOLUME);
  await page.getByTestId('field-count').fill('3');
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);
  await page.screenshot({ path: SHOTS + 'pattern-linear-dark.png' });

  // The dialog is on the screen: its box is inside the 1280 x 800 window.
  const box = await dialog.boundingBox();
  expect(box && box.y >= 0 && box.x >= 0 && box.y + box.height <= 800 && box.x + box.width <= 1280).toBe(true);

  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  // Three holes in all: the one made and two copies at 0 and 12 mm along X.
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);

  // One undo step removes the pattern and leaves the single hole.
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - HOLE_VOLUME);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);
  expect(errors).toEqual([]);
});

test('a circular pattern of one hole around Z, 6 edited to 8: 60 x 60 x 10 - 8 x pi x 2.75^2 x 10 mm3', async ({ page }) => {
  const errors = await open(page, 'light');
  await makeBlock(page);
  await makePointSketch(page);
  await makeHole(page);

  // The split arrow lists the methods; Circular is chosen from it with a real click.
  await page.getByTestId('new-pattern-menu').click();
  await page.getByTestId('new-pattern-circular').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('field-pattern-method')).toHaveValue('circular');
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-axis-choice').selectOption('Z');
  await page.getByTestId('field-count').fill('6');
  await expect(page.getByTestId('field-full-circle')).toBeChecked();
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await expectVolume(page, BLOCK_VOLUME - 6 * HOLE_VOLUME);
  await page.screenshot({ path: SHOTS + 'pattern-circular-light.png' });
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 6 * HOLE_VOLUME);

  // Double-click the pattern in the tree to edit it: the stored count is shown, and 8 replaces it.
  const row = page.locator('[data-testid^="feature-select-pattern_"]').first();
  await row.dblclick();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('field-count')).toHaveValue('6');
  await page.getByTestId('field-count').fill('8');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 8 * HOLE_VOLUME);

  // The edit is one undo step: undo brings back the six.
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 6 * HOLE_VOLUME);
  expect(errors).toEqual([]);
});

test('a count of one says why it is refused beside the field; Cancel leaves the model as it was', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketch(page);
  await makeHole(page);
  const before = (await bodyVolumes(page))[0];

  await page.getByTestId('new-pattern').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-axis-choice').selectOption('X');
  await page.getByTestId('field-count').fill('1');
  // Field errors are said once OK is tried, as in the other dialogs; the sentence sits beside the count.
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByText('Use a whole number of copies, 2 or more')).toBeVisible();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  expect(Math.abs((await bodyVolumes(page))[0]! - before!) / before!).toBeLessThan(0.001);
  expect(errors).toEqual([]);
});

test('light theme: a linear pattern of one hole shows its copies in the open dialog, count 3 at 12 mm', async ({ page }) => {
  const errors = await open(page, 'light');
  await makeBlock(page);
  await makePointSketch(page);
  await makeHole(page);
  await expectVolume(page, BLOCK_VOLUME - HOLE_VOLUME);

  await page.getByTestId('new-pattern').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-axis-choice').selectOption('X');
  await page.getByTestId('field-count').fill('3');
  await page.getByTestId('field-spacing').fill('12 mm');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);
  await page.screenshot({ path: SHOTS + 'pattern-linear-light.png' });
  await page.getByTestId('dialog-cancel').click();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

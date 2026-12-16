// Pattern picks at 1280 x 800 with real mouse clicks in the 3D view. A straight edge as the linear direction is checked by
// volume, then saved, reloaded and edited. Not covered here, and not verified in a browser yet: a face of a hole as the thing
// repeated, and a round face as the circular axis (see the hand-off report).
// The block is 60 x 60 x 10 = 36000 mm3. One M5 through hole takes pi x 2.75^2 x 10 = 237.583 mm3. A blind 12 mm hole 3 mm
// deep takes pi x 6^2 x 3 = 339.292 mm3.

import { expect, test } from '@playwright/test';
import { BLOCK_VOLUME, HOLE_VOLUME, SHOTS, clickWorld, expectVolume, holeAt, makeBlock, makePointSketchAt, open, waitIdle } from './pattern-helpers';

/** Saves on this computer and reloads: the document comes back with its picks. */
async function saveAndReload(page: import('@playwright/test').Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
}

/** Opens the stored pattern for editing: a double-click on its row in the feature tree. */
async function editPattern(page: import('@playwright/test').Page): Promise<void> {
  await page.locator('[data-testid^="feature-select-pattern_"]').first().dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
}

test('a straight edge is the direction: 60 x 60 x 10 - 3 x pi x 2.75^2 x 10 mm3; the edit keeps the picked edge with no new pick', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketchAt(page, [[-12, -4]]);
  await holeAt(page, [-12, -4, 0]);
  await expectVolume(page, BLOCK_VOLUME - HOLE_VOLUME);

  await page.getByTestId('new-pattern').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  // "Picked in the view" with the edge kind: the top front edge of the block runs along X, at y = -30 mm, z = 10 mm.
  await page.getByTestId('field-axis-choice').selectOption('pick');
  await expect(page.getByTestId('field-axis-kind')).toHaveValue('edge');
  await clickWorld(page, [0, -30, 10]);
  await expect(page.getByTestId('axis-pick-label')).toContainText('Edge');
  await page.getByTestId('field-count').fill('3');
  await page.getByTestId('field-spacing').fill('12 mm');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  // Copies at x = -12, 0 and 12: three holes, shown while the dialog is open.
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);

  await saveAndReload(page);
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);

  // Edit: the stored edge comes back as the axis, so OK with nothing changed works, with no new pick.
  await editPattern(page);
  await expect(page.getByTestId('axis-pick-label')).toContainText('Edge');
  // Nothing changed, so OK closes the dialog as unchanged, with no new pick and no change to the model.
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 3 * HOLE_VOLUME);

  // Then only the count changes: four holes, still along the picked edge.
  await editPattern(page);
  await expect(page.getByTestId('axis-pick-label')).toContainText('Edge');
  await page.getByTestId('field-count').fill('4');
  await expectVolume(page, BLOCK_VOLUME - 4 * HOLE_VOLUME);
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 4 * HOLE_VOLUME);
  expect(errors).toEqual([]);
});

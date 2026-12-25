// Pick behaviour of the pattern and hole dialogs at 1280 x 800, with real clicks.
// - A pattern opens on its input, so a click on a face of the hole counts at once, with no "Pick faces" press.
// - The view moves clear of the pattern dialog box, so the part is not under it.
// - A new hole starts with the points of the sketch that was just finished.
import { expect, test } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { BLOCK_VOLUME, clickWorld, expectVolume, holeAt, makeBlock, makePointSketchAt, open, visibleWall, waitIdle, type LocalWindow } from './pattern-helpers';
import { pressTool } from './support/tools';

const WALL = Math.PI * 10 * 10 * 10;

test('a click on a hole wall counts as soon as the pattern dialog opens: no Pick faces press', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketchAt(page, [[-16, 0]]);
  await holeAt(page, [-16, 0, 0], { diameter: '20 mm' });
  await pressTool(page, 'new-pattern');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('view-input')).toBeChecked();
  await settleCamera(page);
  await clickWorld(page, await visibleWall(page, -16, 0, 10, [3, 5, 7]));
  await expect(page.getByTestId('repeat-faces')).toContainText('Hole');
  await page.getByTestId('field-axis-choice').selectOption('X');
  await page.getByTestId('field-count').fill('2');
  await page.getByTestId('field-spacing').fill('22 mm');
  await expectVolume(page, BLOCK_VOLUME - 2 * WALL);
  await page.getByTestId('dialog-ok').click();
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 2 * WALL);
  expect(errors).toEqual([]);
});

test('the view moves clear of the pattern dialog: the part centre is right of the box', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await pressTool(page, 'new-pattern');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const hook = (window as unknown as LocalWindow).__sketchStudio;
        const box = document.querySelector('[data-testid="dialog-box"]')!.getBoundingClientRect();
        const canvas = document.querySelector('[data-testid="viewport-canvas"]')!.getBoundingClientRect();
        const c = hook.project([0, 0, 5]);
        return canvas.left + c.x - box.right;
      }),
    )
    .toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('a new hole starts with the points of the sketch that was just finished', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketchAt(page, [[-12, -4], [12, -4]]);
  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('hole-points-count')).toHaveText('(2 picked)');
  expect(errors).toEqual([]);
});

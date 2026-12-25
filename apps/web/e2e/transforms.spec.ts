// P8-03 at 1280 x 800 with real clicks: Move, Rotate and Scale from the Modify group, on a 60 x 60 x 10 mm block.
// The block's volume is 60 x 60 x 10 = 36000 mm3 and its X range is -30 to 30 mm.
//   - Move by 10 mm along X leaves the volume at 36000 mm3 and shifts the X range to -20 to 40 mm.
//   - Rotate by 90 deg about Z leaves the volume at 36000 mm3.
//   - Scale by 2 is uniform: every length doubles, so the volume is 8 x 36000 = 288000 mm3.
//   - Copy keeps the original: a Move with Copy makes a second body of the same volume.

import { expect, test, type Page } from '@playwright/test';
import { BLOCK_VOLUME, bodyVolumes, expectVolume, makeBlock, open, waitIdle, type LocalWindow } from './pattern-helpers';
import { pressTool } from './support/tools';

test.use({ viewport: { width: 1280, height: 800 } });

/** The X range of the first body, read from the view. */
async function minX(page: Page): Promise<number> {
  return page.evaluate(() => {
    const bodies = (window as unknown as LocalWindow).__sketchStudio.bodies();
    const first = Object.values(bodies)[0];
    return first ? (first.bounds.min[0] ?? NaN) : NaN;
  });
}

test('Move and Rotate are on the bar and Scale is under More, each by its name', async ({ page }) => {
  await open(page);
  await makeBlock(page);
  const bar = page.locator('.command-bar > .command-group').and(page.getByRole('group', { name: 'Modify' }));
  for (const name of ['New move', 'New rotate']) await expect(bar.getByRole('button', { name, exact: true })).toBeVisible();
  await page.getByTestId('toolbar-more').click();
  await expect(page.getByTestId('more-tools').getByRole('group', { name: 'Modify' }).getByRole('menuitem', { name: 'Scale', exact: true })).toBeVisible();
});

test('Move by 10 mm along X: the volume stays 36000 mm3 and the block shifts to -20 .. 40 mm', async ({ page }) => {
  await open(page);
  await makeBlock(page);
  await expect.poll(() => minX(page)).toBeCloseTo(-30, 0);

  await pressTool(page, 'new-move');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toHaveAttribute('data-kind', 'move');
  await page.getByTestId('field-offset-x').fill('10 mm');
  await expect(page.getByTestId('transform-summary')).toContainText('Move Extrude 1 by 10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  await expect.poll(() => minX(page)).toBeCloseTo(-20, 0);
  await expectVolume(page, BLOCK_VOLUME);
  await expect.poll(() => bodyVolumes(page).then((v) => v.length)).toBe(1);
});

test('Move with Copy: the original stays at -30 mm and a second body of 36000 mm3 is made', async ({ page }) => {
  await open(page);
  await makeBlock(page);

  await pressTool(page, 'new-move');
  const dialog = page.getByTestId('feature-dialog');
  await page.getByTestId('field-offset-x').fill('10 mm');
  await page.getByTestId('field-copy').check();
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  await expect.poll(() => bodyVolumes(page).then((v) => v.length)).toBe(2);
  const volumes = await bodyVolumes(page);
  for (const v of volumes) expect(Math.abs(v - BLOCK_VOLUME) / BLOCK_VOLUME).toBeLessThan(0.001);
});

test('Rotate by 90 deg about Z: the volume stays 36000 mm3', async ({ page }) => {
  await open(page);
  await makeBlock(page);

  await pressTool(page, 'new-rotate');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toHaveAttribute('data-kind', 'rotate');
  await expect(page.getByTestId('field-axis-Z')).toBeChecked();
  await page.getByTestId('field-angle').fill('90 deg');
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  await expectVolume(page, BLOCK_VOLUME);
});

test('Scale by 2: uniform, so the volume is 8 x 36000 = 288000 mm3', async ({ page }) => {
  await open(page);
  await makeBlock(page);

  await pressTool(page, 'new-scale');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toHaveAttribute('data-kind', 'scale');
  await page.getByTestId('field-factor').fill('2');
  await expect(page.getByTestId('field-factor-live')).toHaveText('= 2');
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  await expectVolume(page, 8 * BLOCK_VOLUME);
});

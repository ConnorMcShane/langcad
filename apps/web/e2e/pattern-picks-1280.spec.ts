// Pattern picks at 1280 x 800 with real mouse clicks in the 3D view. Each is checked by volume, then saved, reloaded and edited.
// The block is 60 x 60 x 10 = 36000 mm3.
// - A straight edge as the linear direction.
// - The wall of a 20 mm through hole as the seed: 2 copies at 22 mm, 36000 - 2 x pi x 10^2 x 10 mm3.
// - The wall of a 20 mm bore as a circular axis: 6 copies of a 4 mm hole, 36000 - pi x 10^2 x 10 - 6 x pi x 2^2 x 10 mm3.

import { expect, test, type Page } from '@playwright/test';
import { BLOCK_VOLUME, HOLE_VOLUME, clickWorld, expectVolume, holeAt, makeBlock, makePointSketchAt, open, waitIdle, type LocalWindow } from './pattern-helpers';

const WALL_VOLUME = Math.PI * 10 * 10 * 10; // a 20 mm through hole in 10 mm
const SATELLITE_VOLUME = Math.PI * 2 * 2 * 10; // a 4 mm through hole in 10 mm

/** Saves on this computer and reloads: the document comes back with its picks. */
async function saveAndReload(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
}

/** Opens the stored pattern for editing: a double-click on its row in the feature tree. */
async function editPattern(page: Page): Promise<void> {
  await page.locator('[data-testid^="feature-select-pattern_"]').first().dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
}

/**
 * A point on the wall of a hole, found by the same pick the click uses: the first visible wall point of a circle about
 * (cx, cy) with radius r, at one of the heights z. Returns the world point the test then clicks.
 */
async function visibleWall(page: Page, cx: number, cy: number, r: number, zs: number[]): Promise<[number, number, number]> {
  const found = await page.evaluate(
    ({ cx, cy, r, zs }) => {
      const hook = (window as unknown as LocalWindow).__sketchStudio as unknown as {
        project(p: [number, number, number]): { x: number; y: number };
        pickCanvas(x: number, y: number): { kind: string; key?: string } | null;
      };
      for (const z of zs) {
        for (let deg = 0; deg < 360; deg += 10) {
          const a = (deg * Math.PI) / 180;
          const p: [number, number, number] = [cx + r * Math.cos(a), cy + r * Math.sin(a), z];
          const c = hook.project(p);
          const item = hook.pickCanvas(c.x, c.y);
          if (item && item.kind === 'face' && item.key && item.key.includes('/wall')) return p;
        }
      }
      return null;
    },
    { cx, cy, r, zs },
  );
  if (!found) throw new Error('no visible wall point was found');
  return found;
}

test('the wall of a hole is the seed: 2 copies at 22 mm, 36000 - 2 x pi x 10^2 x 10 mm3; saved, reloaded and edited', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketchAt(page, [[-16, 0]]);
  await holeAt(page, [-16, 0, 0], { diameter: '20 mm' });
  await expectVolume(page, BLOCK_VOLUME - WALL_VOLUME);

  await page.getByTestId('new-pattern').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  // "Pick faces" then a click on the wall of the hole: the hole is what is repeated.
  await page.getByTestId('repeat-pick-faces').click();
  await clickWorld(page, await visibleWall(page, -16, 0, 10, [3, 5, 7]));
  await expect(page.getByTestId('repeat-faces')).toContainText('Hole');
  await page.getByTestId('field-axis-choice').selectOption('X');
  await page.getByTestId('field-count').fill('2');
  await page.getByTestId('field-spacing').fill('22 mm');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  // Copies at x = -16 and x = 6, shown while the dialog is open.
  await expectVolume(page, BLOCK_VOLUME - 2 * WALL_VOLUME);
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 2 * WALL_VOLUME);

  await saveAndReload(page);
  await expectVolume(page, BLOCK_VOLUME - 2 * WALL_VOLUME);

  // Edit: the seed is kept, so OK with nothing changed closes, and a spacing change keeps the two holes.
  await editPattern(page);
  await expect(page.locator('[data-testid^="repeat-hole_"]').first()).toBeChecked();
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 2 * WALL_VOLUME);

  await editPattern(page);
  await page.getByTestId('field-spacing').fill('24 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - 2 * WALL_VOLUME);
  expect(errors).toEqual([]);
});

test('a round face is the circular axis: the wall of a 20 mm bore; 36000 - pi x 10^2 x 10 - 6 x pi x 2^2 x 10 mm3; saved, reloaded and edited', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makePointSketchAt(page, [[-16, 0], [0, 0]]);
  await holeAt(page, [-16, 0, 0], { diameter: '4 mm' });
  await holeAt(page, [0, 0, 0], { diameter: '20 mm' });
  await expectVolume(page, BLOCK_VOLUME - WALL_VOLUME - SATELLITE_VOLUME);

  await page.getByTestId('new-pattern').click();
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('field-pattern-method').selectOption('circular');
  await page.locator('[data-testid^="repeat-hole_"]').first().check();
  await page.getByTestId('field-axis-choice').selectOption('pick');
  await page.getByTestId('field-axis-kind').selectOption('face');
  await clickWorld(page, await visibleWall(page, 0, 0, 10, [3, 5, 7]));
  await expect(page.getByTestId('axis-pick-label')).not.toHaveText('');
  await page.getByTestId('field-count').fill('6');
  await expectVolume(page, BLOCK_VOLUME - WALL_VOLUME - 6 * SATELLITE_VOLUME);
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - WALL_VOLUME - 6 * SATELLITE_VOLUME);

  await saveAndReload(page);
  await expectVolume(page, BLOCK_VOLUME - WALL_VOLUME - 6 * SATELLITE_VOLUME);

  // Edit after reload: the stored round face comes back as the axis, so a count change works with no new pick.
  await editPattern(page);
  await expect(page.getByTestId('axis-pick-label')).not.toHaveText('');
  await page.getByTestId('field-count').fill('8');
  await expectVolume(page, BLOCK_VOLUME - WALL_VOLUME - 8 * SATELLITE_VOLUME);
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectVolume(page, BLOCK_VOLUME - WALL_VOLUME - 8 * SATELLITE_VOLUME);
  expect(errors).toEqual([]);
});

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

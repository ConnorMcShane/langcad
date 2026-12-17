// INT-37: an older or unsolved file opened and left alone reads Saved, Undo stays disabled, and the body keeps its volume.
// The file is the stored fixture of P3-03d: its sketch's hole is stored at 12 mm while its gap is 20 mm, so opening it solves
// the sketch, and that must not count as an edit.
import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { bodyVolumes, open, waitIdle } from './pattern-helpers';

const STALE = resolve('apps/web/e2e/fixtures/p3-03d-stale-project.sketch-studio-3d.json');
// The same sketch with two sizes of one distance, 60 mm and 40 mm: a proved conflict. The file opens; the sketch is refused.
const CONFLICT = resolve('apps/web/e2e/fixtures/p3-03d-conflict-project.sketch-studio-3d.json');

test('INT-37: an unsolved file opened by import and left alone reads Saved, Undo is disabled, and the volume stays', async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import').click()]);
  await chooser.setFiles(STALE);
  await waitIdle(page);
  await expect.poll(() => bodyVolumes(page).then((v) => v.length)).toBe(1);
  const volume = (await bodyVolumes(page))[0];
  await page.waitForTimeout(8000);
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await expect(page.getByTestId('undo-button')).toBeDisabled();
  expect((await bodyVolumes(page))[0]).toBeCloseTo(volume!, 6);
  // Next start: no unsaved copy is offered for a plain open, and the file reads as saved.
  await page.reload();
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await waitIdle(page);
  await expect(page.getByTestId('recovery-dialog')).toHaveCount(0);
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
});

// A refused sketch, by hand: the file opens, its sketch says what is wrong, the page stays usable (before the fix, opening the
// sketch looped forever on the refused preview and froze the page), and deleting the conflicting size makes the sketch build.
test('INT-37: a file whose sketch conflicts opens, says what is wrong, and is usable once the conflicting size is deleted', async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import').click()]);
  await chooser.setFiles(CONFLICT);
  await waitIdle(page);
  // The tree says what is wrong.
  await expect(page.getByTestId('feature-row-s1')).toContainText('contradict');
  // The sketch opens (double-click), shows its sizes, and says it is not solved.
  await page.getByTestId('feature-select-s1').dblclick();
  await waitIdle(page);
  await expect(page.locator('[data-testid="sketch-dimension"][data-constraint="kw2"]')).toHaveCount(1);
  await expect(page.getByTestId('sketch-status')).toHaveText('Not solved');
  // The page is not frozen: a timer in the page resolves at once.
  const t0 = Date.now();
  await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
  expect(Date.now() - t0).toBeLessThan(5000);
  // Deleting the conflicting size (the 40 mm distance) leaves a solvable sketch, and the sketch builds.
  await page.locator('[data-testid="sketch-dimension"][data-constraint="kw2"]').click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('sketch-status')).toHaveText(/ways to move/);
  await page.getByTestId('sketch-finish').click();
  await waitIdle(page);
  await expect(page.getByTestId('feature-row-s1')).toContainText('Built');
  await expect.poll(() => bodyVolumes(page).then((v) => v.length)).toBe(1);
  expect((await bodyVolumes(page))[0]).toBeGreaterThan(0);
});

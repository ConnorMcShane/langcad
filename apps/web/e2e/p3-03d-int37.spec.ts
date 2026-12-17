// INT-37: an older or unsolved file opened and left alone reads Saved, Undo stays disabled, and the body keeps its volume.
// The file is the stored fixture of P3-03d: its sketch's hole is stored at 12 mm while its gap is 20 mm, so opening it solves
// the sketch, and that must not count as an edit.
import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { bodyVolumes, open, waitIdle } from './pattern-helpers';

const STALE = resolve('apps/web/e2e/fixtures/p3-03d-stale-project.sketch-studio-3d.json');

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

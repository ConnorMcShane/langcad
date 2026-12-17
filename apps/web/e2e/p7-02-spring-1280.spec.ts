// P7-02 at 1280 px, with real clicks only: a circle of radius 1 swept along a helix (radius 10, pitch 4, three turns, right hand).
// The helix is 3 * sqrt((2 pi 10)^2 + 6^2) long, so the spring's volume is pi * 2^2 * L. Then save, reload, undo, and a changed size:
// the helix's turns go from 3 to 4, which makes the spring longer by one turn.
import { expect, test } from '@playwright/test';
import { drawCircle, editRow, expectBodies, expectVolume, finishSketch, openFresh, reload, rowNamed, save, settle, startSketchOn, bodies } from './p7-02-helpers';

// Pitch 6 and a profile radius of 2: the coils do not touch (6 > 2 * 2). The circle's section is pi * 2^2.
const TURN = Math.hypot(2 * Math.PI * 10, 6);
const SPRING_3 = Math.PI * 4 * 3 * TURN;
const SPRING_4 = Math.PI * 4 * 4 * TURN;

// These specs draw, save, reload, edit and undo in the browser: longer than the default 30 s under load.
test.setTimeout(90_000);

test('a spring at 1280 px: a helix, a circle on it, swept; saved, reloaded, undone, and given four turns', async ({ page }) => {
  const errors = await openFresh(page, 'p7-02-spring-1280');

  // The helix, from the Sweep menu's Helix entry: radius 10 mm, pitch 6 mm, three turns (the default), right hand.
  await page.getByTestId('new-sweep-menu').click();
  await page.getByTestId('new-helix').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('field-radius')).toHaveValue('10 mm');
  await page.getByTestId('field-pitch').fill('6 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect(rowNamed(page, 'Helix')).toBeVisible();
  await expectBodies(page, 0);

  // The profile: a circle of radius 2 on XZ, at (10, 0, 0), where the helix starts.
  await startSketchOn(page, 'tree-plane-xz');
  await drawCircle(page, { x: 10, y: 0 }, 2);
  await finishSketch(page);

  await page.getByTestId('new-sweep').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await rowNamed(page, 'Helix').click();
  await expect(page.getByTestId('field-helix')).not.toHaveValue('');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);

  const [body] = await bodies(page);
  // The volume is read from the tessellated mesh: a 2 mm tube's circle is coarse, so the reading is within 2 per cent.
  expectVolume(body!.volume, SPRING_3, 0.02);
  // The helix rises 3 * 6 = 18 mm, and the circle's radius 2 reaches 2 mm past each end.
  expect(body!.bounds.min[2]).toBeCloseTo(-2, 1);
  expect(body!.bounds.max[2]).toBeCloseTo(20, 1);

  await save(page);
  await reload(page);
  await expectBodies(page, 1);
  expectVolume((await bodies(page))[0]!.volume, SPRING_3, 0.02);

  // The changed size: four turns. The spring follows the helix.
  await editRow(page, 'Helix');
  await page.getByTestId('helix-size-turns').check();
  await page.getByTestId('field-size').fill('4');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(async () => (await bodies(page))[0]!.volume).toBeGreaterThan(SPRING_3 * 1.1);
  expectVolume((await bodies(page))[0]!.volume, SPRING_4, 0.02);

  await page.getByTestId('undo-button').click();
  // Undo restores the three-turn spring; the mesh reading is within the same 2 per cent as before the change.
  await expect.poll(async () => Math.abs((await bodies(page))[0]!.volume - SPRING_3) / SPRING_3).toBeLessThan(0.02);
  await settle(page);
  expect(errors).toEqual([]);
});

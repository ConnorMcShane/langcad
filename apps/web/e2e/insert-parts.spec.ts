// Bought parts by hand: click the holes, and real screws, nuts and bearings go in, as one line of the program.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickWorld, open, visibleWall, waitIdle } from './pattern-helpers';

const PLATE = `model("Plate")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (60, 40))
}
plate = extrude(s, distance: 8 mm)
spots = sketch(on: plate.top) {
  a = point((-15, 0))
  b = point((15, 0))
}
holes = hole([spots.a, spots.b], diameter: 4.5 mm, through: true)
`;
const text = (page: Page) => page.getByTestId('program-text');

test('screws and nuts go into the holes that are clicked', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(PLATE);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();

  await page.getByTestId('new-standard-part').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  for (const [i, x] of [-15, 15].entries()) {
    await clickWorld(page, await visibleWall(page, x, 0, 2.25, [7, 6, 5, 4]));
    await expect(page.getByTestId('insert-count')).toHaveText(`(${i + 1} picked)`);
  }
  // Proposed from the hole: 4.5 mm wide is an M4, and 8 mm deep with a nut behind it is 12 mm long.
  await expect(page.getByTestId('field-insert-size')).toHaveValue('M4');
  await expect(page.getByTestId('field-insert-length')).toHaveValue('12 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  await page.getByTestId('new-standard-part').click();
  await page.getByTestId('field-insert-part').selectOption('nut');
  await settleCamera(page);
  await expect(page.getByTestId('dialog-name')).toHaveValue('Nut 1');
  await clickWorld(page, await visibleWall(page, 15, 0, 2.25, [7, 6, 5, 4]));
  await expect(page.getByTestId('field-insert-size')).toHaveValue('M4');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  // Everything is in view again, and undo takes the nut away as one step.
  await expect(page.locator('[data-testid^="body-visible-"]')).toHaveCount(3);
  await expect(page.locator('[data-testid^="body-visible-"][aria-pressed="true"]')).toHaveCount(0);
  expect(await bodyVolumes(page)).toHaveLength(3);
  await page.screenshot({ path: '/private/tmp/claude-501/s/468759476169/scratchpad/insert.png' });
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/screw\("M4", length: 12 mm, at: \[\(-15 mm, 0 mm, 8 mm\), \(15 mm, 0 mm, 8 mm\)\]/);
  await expect(text(page)).toHaveValue(/nut\("M4", at: \(15 mm, 0 mm, 0 mm\), facing: -Z/);
  await page.getByTestId('undo-button').click();
  await expect(text(page)).not.toHaveValue(/nut\(/);
  await expect(text(page)).toHaveValue(/screw\(/);
  expect(errors).toEqual([]);
});

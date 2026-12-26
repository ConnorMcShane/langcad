// A size that is changed in the sketcher is written where the program says it, with the real solver: a grid stays a grid.
import { expect, test } from '@playwright/test';
import { bodyVolumes, expectVolume, open, waitIdle } from './pattern-helpers';
import { labelFor, valueInput } from './sketch-helpers';

const PLATE = `model("Plate")
s = sketch(on: XY) {
  edge = rect(center: (0, 0), size: (60, 40))   # the outline
  holes = grid(circle(diameter: 8 mm), center: (0, 0), count: (2, 1), spacing: (30, 20))
}
plate = extrude(s, distance: 10 mm)
`;

test('one hole of a grid gets another size in the sketcher: all of them do, and the program changes in one place', async ({ page }) => {
  const errors = await open(page);
  const text = page.getByTestId('program-text');
  await page.getByTestId('program-toggle').click();
  await text.fill(PLATE);
  await text.press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('edit-s').click({ force: true });
  const labels = page.locator('.sk-dim[data-constraint]').filter({ hasText: '8' });
  await expect(labels.first()).toBeVisible();
  const id = (await labels.first().getAttribute('data-constraint'))!;
  await labelFor(page, id).dblclick();
  await valueInput(page).fill('10');
  await valueInput(page).press('Enter');
  await expect(page.locator('.sk-dim[data-constraint]').filter({ hasText: '10' })).toHaveCount(2);
  await page.getByTestId('sketch-finish').click();
  await waitIdle(page);
  await expectVolume(page, 24_000 - 2 * Math.PI * 25 * 10);
  await page.getByTestId('program-toggle').click();
  await expect(text).toHaveValue(PLATE.replace('diameter: 8 mm', 'diameter: 10 mm'));
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expect(text).toHaveValue(PLATE);
  expect(errors).toEqual([]);
});

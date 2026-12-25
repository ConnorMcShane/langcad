// A cable between two sockets that are clicked: it shows at once, and its size can be changed later.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickFace, open, waitIdle } from './pattern-helpers';

const PARTS = `model("Two boxes")
a = sketch(on: XY) {
  r = rect(center: (-40, 0), size: (20, 30))
}
left = extrude(a, distance: 15 mm)
b = sketch(on: XY) {
  r = rect(center: (40, 0), size: (20, 30))
}
right = extrude(b, distance: 25 mm)
`;
const text = (page: Page) => page.getByTestId('program-text');

test('a cable runs between two faces that are clicked, and can be made thicker', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(PARTS);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(2);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();

  await page.getByTestId('new-cable').click();
  await expect(page.getByTestId('cable-next')).toContainText('where the cable starts');
  await settleCamera(page);
  await clickFace(page, [-40, 5, 15]);
  await expect(page.getByTestId('cable-next')).toHaveText('Now click the flat face where it ends.');
  await clickFace(page, [40, 5, 25]);
  await expect(page.getByTestId('view-result')).toBeChecked();
  await expect(page.getByTestId('cable-next')).toHaveCount(0);
  // The bend may be left empty.
  await expect(page.getByTestId('feature-dialog').locator('.field-error')).toHaveCount(0);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  expect(await bodyVolumes(page)).toHaveLength(3);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/cable\(from: \(-40 mm, 0 mm, 15 mm\), to: \(40 mm, 0 mm, 25 mm\), via: \[.*\], diameter: 3 mm\)/);

  await page.getByRole('button', { name: /^Cable 1/ }).first().dblclick();
  await expect(page.getByTestId('field-cable-diameter')).toHaveValue('3 mm');
  await page.getByTestId('field-cable-diameter').fill('4 mm');
  await page.getByTestId('field-cable-bend').fill('9 mm');
  await page.getByTestId('field-cable-startPin').fill('Pico GP5');
  await page.getByTestId('field-cable-endPin').fill('encoder A');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  await expect(text(page)).toHaveValue(/diameter: 4 mm, bend: 9 mm, pins: \("Pico GP5", "encoder A"\)\)/);
  expect(errors).toEqual([]);
});

test('a new cable can get a groove to lie in', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(`${PARTS}c = sketch(on: XY) {
  r = rect(center: (0, 0), size: (58, 30))
}
middle = extrude(c, distance: 40 mm)
`);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(3);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('new-cable').click();
  await settleCamera(page);
  await clickFace(page, [-46, 0, 15]);
  await clickFace(page, [45, 0, 25]);
  await page.getByTestId('field-cable-room').selectOption('middle');
  await expect(page.getByTestId('field-cable-open')).toHaveValue('Z');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/channel\(middle, cable: \w+, open: Z\)/);
  expect(await bodyVolumes(page)).toHaveLength(4);
  expect(errors).toEqual([]);
});

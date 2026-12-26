// Gears by hand: click the shaft, and two gears that fit go on it and turn together. All of it is a few lines of the program.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickFace, open, waitIdle } from './pattern-helpers';
import { pressTool } from './support/tools';

const SHAFT = `model("Shaft")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (60, 40))
}
block = extrude(s, distance: 6 mm)
p = sketch(on: block.top) {
  rod = circle(center: (0, 0), diameter: 6 mm)
}
shaft = extrude(p, distance: 24 mm, join: block)
`;
const text = (page: Page) => page.getByTestId('program-text');
const bodies = async (page: Page, n: number): Promise<void> => {
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 30_000 }).toBe(n);
  await waitIdle(page);
};
const done = async (page: Page): Promise<void> => {
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('gears-dialog')).toHaveCount(0, { timeout: 30_000 });
};

test('two gears go on the shaft that is clicked, a third one runs with them, and they turn together', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(SHAFT);
  await text(page).press('ControlOrMeta+Enter');
  await bodies(page, 1);
  await page.getByTestId('program-toggle').click();

  await pressTool(page, 'new-gears');
  await settleCamera(page);
  await clickFace(page, [3 * Math.SQRT1_2, -3 * Math.SQRT1_2, 20]);
  // A rod carries the gear at its end, and the bore holds on it.
  await expect(page.getByTestId('field-gear-start')).toHaveValue('22 mm');
  await expect(page.getByTestId('field-gear-bore1')).toHaveValue('6.1 mm');
  await expect(page.getByTestId('gear-facts')).toHaveText('The two shafts are 45 mm apart. One turn of the second one takes 2 turns of the first.');
  await page.getByTestId('field-gear-teeth2').fill('x');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByText('Enter a whole number from 6 to 400.')).toBeVisible();
  await page.getByTestId('field-gear-teeth2').fill('30');
  await done(page);
  await bodies(page, 3);
  await expect(page.getByTestId('motion-gear_drive')).toBeVisible();

  await pressTool(page, 'new-gears');
  await page.getByTestId('field-gear-with').selectOption({ index: 2 });
  await expect(page.getByTestId('field-gear-axis')).toHaveCount(0);
  await page.getByTestId('field-gear-teeth2').fill('12');
  await done(page);
  await bodies(page, 4);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/gear_drive_2 = gears\(driven_gear, driven_gear_2\)/);

  // One step each for the user.
  await page.getByTestId('undo-button').click();
  await page.getByTestId('undo-button').click();
  await expect(text(page)).toHaveValue(SHAFT);
  expect(errors).toEqual([]);
});

test('a belt drive lists the belt to buy, and a belt that is too short is refused in the window', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await pressTool(page, 'new-gears');
  await page.getByTestId('field-gear-kind').selectOption('belt');
  await expect(page.getByTestId('field-gear-belt')).toHaveValue('160 mm');
  await page.getByTestId('field-gear-belt').fill('80 mm');
  await expect(page.getByTestId('gears-error')).toContainText('belt');
  await page.getByTestId('field-gear-belt').fill('250 mm');
  await expect(page.getByTestId('gears-error')).toHaveCount(0);
  await done(page);
  await bodies(page, 3);
  await page.getByTestId('motion-belt_drive').fill('90');
  await page.getByRole('button', { name: 'Parts', exact: true }).click();
  await expect(page.getByText(/GT2 belt, closed, 250 mm/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('planetary gears are drawn as one set, and the sun takes the carrier round', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await pressTool(page, 'new-gears');
  await page.getByTestId('field-gear-kind').selectOption('planets');
  await expect(page.getByTestId('field-gear-toward')).toHaveCount(0);
  await expect(page.getByTestId('gear-facts')).toHaveText('The ring has 45 teeth. One turn of the carrier takes 4 turns of the sun.');
  await done(page);
  // Sun, three planets, ring and carrier.
  await bodies(page, 6);
  await page.getByTestId('motion-sun_turn').fill(String(Math.PI));
  const turned = (): Promise<number> => page.evaluate(() => {
    const m = (window as unknown as { __sketchStudio: { poses(): Record<string, readonly number[]> } }).__sketchStudio.poses().carrier;
    return m ? (Math.atan2(m[4]!, m[0]!) * 180) / Math.PI : 0;
  });
  await expect.poll(turned).toBeCloseTo(45, 0);
  expect(errors).toEqual([]);
});

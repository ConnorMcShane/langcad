// The Text button: click a face, type, and the words stand on it or are cut into it.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickFace, open, waitIdle } from './pattern-helpers';

const PLATE = `model("Lid")
a = sketch(on: XY) {
  r = rect(center: (0, 0), size: (80, 40))
}
lid = extrude(a, distance: 6 mm)
`;
const SOLID = 80 * 40 * 6;
const text = (page: Page) => page.getByTestId('program-text');

test('words go on a face that is clicked, raised or cut in, in one window', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(PLATE);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();

  await page.getByTestId('new-text').click();
  await expect(page.getByTestId('text-next')).toHaveText('Click the flat face that the words go on.');
  await settleCamera(page);
  await clickFace(page, [20, 10, 6]);
  await expect(page.getByTestId('text-next')).toHaveCount(0);
  // The click leaves the keys with the words.
  await page.keyboard.type('Mug 8');
  await expect(page.getByTestId('field-text-words')).toHaveValue('Mug 8');
  await expect(page.getByTestId('text-fits')).toContainText(/fits the face: [\d.]+ mm/);
  await expect(page.getByTestId('view-result')).toBeChecked();
  await page.screenshot({ path: 'test-results/shots/text/tool.png' });
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  const [raised] = await bodyVolumes(page);
  expect(await bodyVolumes(page)).toHaveLength(1);
  expect(raised!).toBeGreaterThan(SOLID + 100);

  // One step back takes the words and their letters away together.
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  expect((await bodyVolumes(page))[0]!).toBeCloseTo(SOLID, 1);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  expect((await bodyVolumes(page))[0]!).toBeCloseTo(raised!, 1);

  // On the front, cut in, at a size of its own.
  await page.getByTestId('new-text').click();
  await settleCamera(page);
  await clickFace(page, [30, -20, 3]);
  await page.keyboard.type('MILK');
  await page.getByTestId('field-text-how').selectOption('cut');
  await page.getByTestId('field-text-height').fill('3 mm');
  await page.getByTestId('field-text-depth').fill('0.6 mm');
  await page.screenshot({ path: 'test-results/shots/text/tool-front.png' });
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  const [cut] = await bodyVolumes(page);
  expect(cut!).toBeLessThan(raised! - 5);
  expect(cut!).toBeGreaterThan(raised! - 40);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/text\("Mug 8", at: at, height: [\d.]+ mm, align: center\)/);
  await expect(text(page)).toHaveValue(/text\("MILK", at: at, height: 3 mm, align: center\)/);
  await expect(text(page)).toHaveValue(/cut: lid/);
  expect(errors).toEqual([]);
});

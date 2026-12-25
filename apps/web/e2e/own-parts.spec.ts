// A part of the user's own: drawn, saved to the library, and used again after a reload, with the opening and the screws it needs.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickFace, open, SHOTS, waitIdle } from './pattern-helpers';

const LAMP = `model("Lamp")
s = sketch(on: XY) {
  rim = circle(center: (0, 0), diameter: 50)
  a = circle(center: (20, 0), diameter: 4.5)
  b = circle(center: (-20, 0), diameter: 4.5)
}
flange = extrude(s, distance: 5 mm)
n = sketch(on: flange.top) {
  c = circle(center: (0, 0), diameter: 28)
}
neck = extrude(n, distance: 20 mm, join: flange)
`;
const SHADE = `model("Shade")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (90, 70))
}
plate = extrude(s, distance: 3 mm)
`;
const text = (page: Page) => page.getByTestId('program-text');

async function write(page: Page, program: string): Promise<void> {
  await page.getByTestId('program-toggle').click();
  await text(page).fill(program);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
  await settleCamera(page);
}

async function saveAndReload(page: Page): Promise<void> {
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

test('a part that was drawn is saved to the library and used in another model', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await write(page, LAMP);
  await page.locator('[data-testid^="body-row-"]').click({ button: 'right' });
  await page.getByTestId('part-menu-save').click();
  await expect(page.getByTestId('save-part-body')).not.toHaveText('none yet, click one');
  await expect(page.getByTestId('save-part-ok')).toBeDisabled();
  await settleCamera(page);
  await clickFace(page, [0, -20, 5]);
  await expect(page.getByTestId('save-part-round')).toHaveValue('28.5');
  await expect(page.getByTestId('save-part-panel')).toContainText('Held by 2 M4 screws');
  await expect(page.getByTestId('save-part-name')).toHaveValue('Lamp');
  await page.getByTestId('save-part-name').fill('Lamp holder E27');
  await page.getByTestId('save-part-words').fill('bulb socket');
  await page.getByTestId('save-part-note').fill('measured with a caliper');
  await page.screenshot({ path: `${SHOTS}own-save.png` });
  await page.getByTestId('save-part-ok').click();
  await expect(page.getByTestId('save-part-done')).toContainText('Lamp holder E27', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('save-part-panel')).toHaveCount(0);

  await write(page, SHADE);
  await saveAndReload(page);
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
  await waitIdle(page);
  const [before] = await bodyVolumes(page);
  await page.getByTestId('new-standard-part').click();
  await page.getByTestId('field-insert-part').selectOption('part');
  await page.getByTestId('field-insert-search').fill('bulb');
  await page.getByTestId('field-insert-library').selectOption({ label: 'Lamp holder E27' });
  await expect(page.getByTestId('library-note')).toContainText('measured with a caliper');
  await settleCamera(page);
  await clickFace(page, [30, -20, 3]);
  await expect(page.getByTestId('motor-note')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}own-insert.png` });
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  const volumes = await bodyVolumes(page);
  expect(volumes).toHaveLength(2);
  const cut = Math.PI * (14.25 ** 2 + 2 * 2.25 ** 2) * 3;
  expect(volumes.some((v) => Math.abs(v - (before! - cut)) < 40)).toBe(true);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/part\("Lamp holder E27", at: .*sha256: "[0-9a-f]{64}"\)/);
  await page.screenshot({ path: `${SHOTS}own-done.png` });

  // Out of the library, the model keeps its part.
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('new-standard-part').click();
  await page.getByTestId('field-insert-part').selectOption('part');
  await page.getByTestId('field-insert-library').selectOption({ label: 'Lamp holder E27' });
  // A copy of the library, to bring it back later or in another browser.
  const [copy] = await Promise.all([page.waitForEvent('download'), page.getByTestId('library-file-save').click()]);
  const file = await copy.path();
  await expect(page.getByTestId('library-file-said')).toHaveText('Saved 1 part to a file.');
  await page.screenshot({ path: `${SHOTS}own-file.png` });
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('library-remove').click();
  await expect(page.getByTestId('field-insert-library').locator('optgroup[label="Your own"]')).toHaveCount(0);
  await page.getByTestId('dialog-cancel').click();
  await saveAndReload(page);
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(2);

  // In another browser, which has neither the part nor its shape, the file brings both.
  const elsewhere = await browser.newContext();
  const there = await elsewhere.newPage();
  const errorsThere = await open(there);
  await write(there, SHADE);
  await there.getByTestId('new-standard-part').click();
  await there.getByTestId('field-insert-part').selectOption('part');
  await expect(there.getByTestId('library-file-save')).toHaveCount(0);
  await there.getByTestId('library-file-input').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(there.getByTestId('library-file-said')).toHaveText('This is not a file of library parts.');
  await there.getByTestId('library-file-input').setInputFiles({ name: 'my-parts.json', mimeType: 'application/json', buffer: readFileSync(file) });
  await expect(there.getByTestId('library-file-said')).toHaveText('Added 1 part.');
  await there.getByTestId('field-insert-library').selectOption({ label: 'Lamp holder E27' });
  await settleCamera(there);
  await clickFace(there, [30, -20, 3]);
  await there.getByTestId('dialog-ok').click();
  await expect(there.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(async () => (await bodyVolumes(there)).length, { timeout: 20_000 }).toBe(2);
  expect(errorsThere).toEqual([]);
  await elsewhere.close();
  expect(errors).toEqual([]);
});

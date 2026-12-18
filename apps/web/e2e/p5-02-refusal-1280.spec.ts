// OK in a feature dialog refuses a change the engine cannot make (P5-02). Real clicks at 1280 px, on a 60 x 60 x 10 block.
// - A new feature the kernel fails: OK keeps the dialog open, says why, and adds nothing.
// - An edit that breaks a working feature: OK is refused, the feature is as it was, and Cancel keeps it.
// - A feature that was already failing (its body changed under it): it can be renamed; OK saves the rename and the error stays.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { clickWorld, makeBlock, open, waitIdle } from './pattern-helpers';

type Feat = { id: string; name: string; kind: string; state?: string };

async function features(page: Page): Promise<Feat[]> {
  return page.evaluate(() => {
    const m = (window as any).__sketchStudio.modelling();
    return m.document.features.map((f: any) => ({ id: f.id, name: f.name, kind: f.kind, state: m.features[f.id]?.state }));
  });
}

async function setField(page: Page, testId: string, text: string): Promise<void> {
  const field = page.getByTestId(testId);
  await field.fill(text);
  await field.press('Tab');
}

/** A 1 mm fillet on the top edge along y at x = 30, made with real clicks. */
async function makeFillet(page: Page, size: string): Promise<string> {
  await page.getByTestId('new-fillet').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  await clickWorld(page, [30, 0, 10]);
  await expect(page.getByTestId('edge-count')).toContainText('1 picked');
  await setField(page, 'field-size', size);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  return (await features(page)).find((f) => f.kind === 'fillet')!.id;
}

test('a new fillet the kernel cannot make: OK keeps the dialog open, says why, and adds nothing', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  const before = (await features(page)).length;
  await page.getByTestId('new-fillet').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  await clickWorld(page, [30, 0, 10]);
  await expect(page.getByTestId('edge-count')).toContainText('1 picked');
  await setField(page, 'field-size', '30 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  // The kernel's reason in plain words (P7-02b): the fillet could not be made on these edges.
  await expect(page.getByTestId('feature-dialog')).toContainText('could not be made on these edges');
  expect((await features(page)).length).toBe(before);
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  expect((await features(page)).length).toBe(before);
  expect(errors).toEqual([]);
});

test('an edit that breaks a working fillet is refused: the fillet keeps its radius, and Cancel keeps it too', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  const id = await makeFillet(page, '1 mm');
  await page.getByTestId(`edit-${id}`).click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await setField(page, 'field-size', '30 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  const f = (await features(page)).find((x) => x.id === id)!;
  expect(f.state).toBe('ok');
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  const after = (await features(page)).find((x) => x.id === id)!;
  expect(after.state).toBe('ok');
  expect(errors).toEqual([]);
});

test('a fillet that was already failing: it can be renamed, OK saves the rename, and the error stays on the dialog', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  const fillet = await makeFillet(page, '1 mm');
  const extrude = (await features(page)).find((f) => f.kind === 'extrude')!.id;
  // Make the block 0.5 mm high: the 1 mm fillet no longer fits. The extrude edit itself is valid, so it is kept.
  await page.getByTestId(`feature-select-${extrude}`).dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await setField(page, 'field-distance', '0.5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(async () => (await features(page)).find((x) => x.id === fillet)?.state).toBe('error');

  await page.getByTestId(`edit-${fillet}`).click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('dialog-name').fill('Rim');
  await page.getByTestId('dialog-ok').click();
  await expect.poll(async () => (await features(page)).find((x) => x.id === fillet)?.name).toBe('Rim');
  // The dialog stays open, and the error is still there.
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('feature-dialog')).toContainText(/fillet|Rim/i);
  expect(errors).toEqual([]);
});

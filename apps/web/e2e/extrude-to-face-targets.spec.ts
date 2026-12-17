// Extrude up to a face (P4-05) at 1280 x 800, with real mouse clicks and keys: a second face picked as the target, the refusals
// (behind, not parallel, not flat), Join and Cut, and the target moving when an earlier size changes.
// Parts: the block is 60 x 60 x 10 (x -30..30, y -30..30, z 0..10, 36000 mm3). Body 2 is 20 x 20 x 20 at x 20..40 (8000 mm3);
// its top is z = 20. The square is 10 x 10 at (2, 3) on Top (1000 mm3 up to z 10, 2000 mm3 up to z 20).
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickPlane, clickWorld, makeBlock, open, waitIdle } from './pattern-helpers';

/** A rectangle on Top from p0 to p1, extruded as a new body of the given height. */
async function rectBody(page: Page, p0: [number, number], p1: [number, number], height: string): Promise<void> {
  await makeRect(page, p0, p1);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill(height);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

async function makeRect(page: Page, p0: [number, number], p1: [number, number]): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: p0[0], y: p0[1] });
  await clickPlane(page, { x: p1[0], y: p1[1] });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

/** A circle of radius r centred at c on Top, extruded as a new body of the given height. */
async function cylinderBody(page: Page, c: [number, number], r: number, height: string): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('c');
  await clickPlane(page, { x: c[0], y: c[1] });
  await clickPlane(page, { x: c[0] + r, y: c[1] });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill(height);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

async function sortedVolumes(page: Page): Promise<number[]> {
  return (await bodyVolumes(page)).sort((a, b) => a - b);
}

async function saveAndReload(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
}

/** Opens the extrude dialog for a new feature, the End condition "Up to a face". */
async function openUpToFace(page: Page, mode: 'new' | string = 'new'): Promise<void> {
  if (mode === 'new') await page.getByTestId('new-extrude').click();
  else await page.locator('[data-testid^="feature-select-"]', { hasText: mode }).dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-extent').selectOption('toFace');
}

/** Picks a face with a real click in the view, and waits for the label to show it. */
async function pickFaceAt(page: Page, p: [number, number, number]): Promise<void> {
  await page.getByTestId('field-face-pick').click();
  await settleCamera(page);
  await clickWorld(page, p);
  await expect(page.getByTestId('field-face-label')).toContainText('Face');
}

test('a second face as the target: the square goes up to the top of body 2 (z 20), 2000 mm3; the target moves when body 2 grows', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page);
  await makeBlock(page);
  await rectBody(page, [20, -10], [40, 10], '20 mm');
  await makeRect(page, [2, 3], [12, 13]);

  // First the top of the block (z 10): a new body of 1000 mm3.
  await openUpToFace(page);
  await pickFaceAt(page, [0, 0, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(1000, 1), expect.closeTo(8000, 1), expect.closeTo(36000, 1)]);

  // Change of target: edit it, pick body 2's top (z 20): 10 x 10 x 20 = 2000 mm3.
  await openUpToFace(page, 'Extrude 3');
  await pickFaceAt(page, [35, 0, 20]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(2000, 1), expect.closeTo(8000, 1), expect.closeTo(36000, 1)]);

  // Undo the target change, then redo it, with the buttons (undo history lasts for the session, not across a reload).
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(1000, 1), expect.closeTo(8000, 1), expect.closeTo(36000, 1)]);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(2000, 1), expect.closeTo(8000, 1), expect.closeTo(36000, 1)]);

  await saveAndReload(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(2000, 1), expect.closeTo(8000, 1), expect.closeTo(36000, 1)]);

  // The target moves: body 2 becomes 30 mm tall, its top is z 30, and the square follows it: 10 x 10 x 30 = 3000 mm3.
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Extrude 2' }).dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('30 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(3000, 1), expect.closeTo(12000, 1), expect.closeTo(36000, 1)]);
  expect(errors).toEqual([]);
});

test('a face behind the sketch is refused in words: the top with the direction flipped (no length)', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  await makeRect(page, [2, 3], [12, 13]);
  await openUpToFace(page);
  await page.getByTestId('field-flip').check();
  await pickFaceAt(page, [0, 0, 10]);
  await expect(page.getByTestId('feature-dialog')).toContainText('no length');
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(36000, 1)]);
  expect(errors).toEqual([]);
});

test('a flat face that is not parallel to the sketch is refused in words: the block side', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  await makeRect(page, [2, 3], [12, 13]);
  await openUpToFace(page);
  await pickFaceAt(page, [0, -30, 5]);
  await expect(page.getByTestId('feature-dialog')).toContainText('not parallel');
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a click on a plane while picking a face takes the plane as the end (up to a face or plane): no refusal, and the field names it', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  // An offset plane 20 mm above Top: once a body exists the origin planes are hidden, so this is the plane to click.
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-method-offset').click();
  await page.getByTestId('plane-distance').fill('20 mm');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-extent').selectOption('toFace');
  await page.getByTestId('field-face-pick').click();
  await settleCamera(page);
  // The plane point the probe showed to be picked as a plane (a point clear of the block and the square).
  await clickWorld(page, [0, 50, 20]);
  // A plane is an end for the extrude now (P7-01): the refusal "That is a plane" is gone and the plane is named.
  await expect(page.getByTestId('viewport-notice')).not.toContainText('That is a plane');
  // The point is a plane: the offset plane, or the XZ origin plane (not parallel to the sketch, so the document refuses it in words).
  await expect(page.getByTestId('field-face-label')).toContainText(/Up to (Plane 1|the XZ plane)/);
  await page.getByTestId('dialog-cancel').click();
  expect(errors).toEqual([]);
});

test('a curved face is refused in words: the side of a cylinder (not flat)', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  await cylinderBody(page, [40, 0], 5, '10 mm');
  await makeRect(page, [2, 3], [12, 13]);
  await openUpToFace(page);
  await pickFaceAt(page, [45, 0, 5]);
  await expect(page.getByTestId('feature-dialog')).toContainText('not flat');
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Join up to the top (z 10): a 10 x 10 x 10 = 1000 mm3 square outside the block joins it: 36000 + 1000 = 37000 mm3', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  await makeRect(page, [40, 3], [50, 13]);
  await openUpToFace(page);
  await page.getByTestId('op-join').click();
  await page.getByTestId('field-target').selectOption({ label: 'Extrude 1' });
  await pickFaceAt(page, [0, 0, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(37000, 1)]);
  expect(errors).toEqual([]);
});

test('Cut up to the top (z 10): the 10 x 10 x 10 = 1000 mm3 under the square leaves 36000 - 1000 = 35000 mm3', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  await makeRect(page, [2, 3], [12, 13]);
  await openUpToFace(page);
  await page.getByTestId('op-cut').click();
  await page.getByTestId('field-target').selectOption({ label: 'Extrude 1' });
  await pickFaceAt(page, [0, 0, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(35000, 1)]);
  expect(errors).toEqual([]);
});

test('a press on the block top where a sketch region lies under it picks the face, not the region: 10 x 10 x 10 = 1000 mm3', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  // The square's region is on Top (z 0), so a press at (7, 8) on the block top (z 10) passes through it: the face must still win.
  await makeRect(page, [2, 3], [12, 13]);
  await openUpToFace(page);
  await pickFaceAt(page, [7, 8, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(1000, 1), expect.closeTo(36000, 1)]);
  expect(errors).toEqual([]);
});

test('a face made by a later feature is refused when the extrude is moved above it: the tree says why, and nothing changes', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await open(page);
  await makeBlock(page);
  await rectBody(page, [20, -10], [40, 10], '20 mm');
  await makeRect(page, [2, 3], [12, 13]);
  await openUpToFace(page);
  await pickFaceAt(page, [35, 0, 20]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(2000, 1), expect.closeTo(8000, 1), expect.closeTo(36000, 1)]);

  // Alt+Up moves the extrude above the sketch (allowed), then above body 2, which it takes its face from (refused).
  const row = page.locator('[data-testid^="feature-select-"]', { hasText: 'Extrude 3' });
  await row.focus();
  await row.press('Alt+ArrowUp');
  await waitIdle(page);
  await row.press('Alt+ArrowUp');
  await expect(page.getByTestId('tree-notice')).toContainText('uses a feature below this position');
  await waitIdle(page);
  await expect.poll(() => sortedVolumes(page)).toEqual([expect.closeTo(2000, 1), expect.closeTo(8000, 1), expect.closeTo(36000, 1)]);
  expect(errors).toEqual([]);
});

const SHOT_DIR = '/private/tmp/claude-501/s/468759476169/scratchpad/p5b/shots';

for (const theme of ['dark', 'light'] as const) {
  test(`screenshot in the ${theme} theme: the up-to-face dialog with the picked face and a 2 mm extra distance`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors = await open(page, theme);
    await makeBlock(page);
    await makeRect(page, [2, 3], [12, 13]);
    await openUpToFace(page);
    await pickFaceAt(page, [0, 0, 10]);
    await page.getByTestId('field-offset').fill('2 mm');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: `${SHOT_DIR}/toface-${theme}.png` });
    await page.getByTestId('dialog-cancel').click();
    expect(errors).toEqual([]);
  });
}

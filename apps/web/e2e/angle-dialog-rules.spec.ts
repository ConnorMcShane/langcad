// The angle method's axis rules, with real clicks at 1280 x 800 (P5-01d). The block is 60 x 60 x 10 (x -30..30, y -30..30,
// z 0..10), so its top face is z = 10 and its top front edge runs along X at y = -30, z = 10. Its vertical edge at
// x = 30, y = -30 runs along Z.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { clickWorld, makeBlock, open } from './pattern-helpers';

/** Opens the plane dialog with the Angle method. */
async function newAnglePlane(page: Page): Promise<void> {
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-method-angle').click();
}

/** Whether an option of a select is disabled. */
async function optionDisabled(page: Page, select: string, value: string): Promise<boolean> {
  return page.evaluate(
    ([s, v]) => (document.querySelector(`[data-testid="${s}"] option[value="${v}"]`) as HTMLOptionElement | null)?.disabled ?? false,
    [select, value] as const,
  );
}

test('the axis starts in the base, and only the origin axes lying in the base are offered', async ({ page }) => {
  // Top (XY) has normal Z: X and Y lie in it, Z does not. Right (YZ) has normal X: Y and Z lie in it. Front (XZ) has normal Y.
  const errors = await open(page);
  await newAnglePlane(page);
  await expect(page.getByTestId('plane-axis')).toHaveValue('origin:X');
  expect(await optionDisabled(page, 'plane-axis', 'origin:Z')).toBe(true);
  expect(await optionDisabled(page, 'plane-axis', 'origin:X')).toBe(false);

  await page.getByTestId('plane-base').selectOption('origin:YZ');
  await expect(page.getByTestId('plane-axis')).toHaveValue('origin:Y');
  expect(await optionDisabled(page, 'plane-axis', 'origin:X')).toBe(true);

  // Front: the Y axis is left, so the axis moves to X, the first that lies in Front.
  await page.getByTestId('plane-base').selectOption('origin:XZ');
  await expect(page.getByTestId('plane-axis')).toHaveValue('origin:X');
  expect(await optionDisabled(page, 'plane-axis', 'origin:Y')).toBe(true);
  expect(errors).toEqual([]);
});

test('a flat face is refused in words and picking goes on; a straight edge then gives the axis', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await newAnglePlane(page);
  await page.getByTestId('plane-pick-axis').click();
  await settleCamera(page);
  // The top face of the block: it gives no axis.
  await clickWorld(page, [0, 0, 10]);
  // The message stands under Axis, the field it is about, and the Angle field is not marked.
  await expect(page.getByTestId('plane-axis-error')).toHaveText('That face is flat, so it gives no axis. Click a straight edge, a circular edge, or a cylinder or cone face.');
  await expect(page.getByTestId('plane-axis')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('plane-angle-input-error')).toHaveCount(0);
  await expect(page.getByTestId('plane-pick-axis')).toHaveAttribute('aria-pressed', 'true');
  // The top front edge: a straight line. The pick ends and the axis is the picked edge.
  await clickWorld(page, [0, -30, 10]);
  await expect(page.getByTestId('plane-pick-axis')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('plane-axis')).toHaveValue('picked');
  await expect(page.getByTestId('plane-axis-error')).toHaveCount(0);
  await expect(page.getByTestId('plane-angle-input-error')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a picked edge that is not parallel to the base says why the plane cannot be built', async ({ page }) => {
  // The vertical edge runs along Z: with Top as the base it is not in the base, so the plane has no turn.
  const errors = await open(page);
  await makeBlock(page);
  await newAnglePlane(page);
  await page.getByTestId('plane-pick-axis').click();
  await settleCamera(page);
  await clickWorld(page, [30, -30, 5]);
  await expect(page.getByTestId('plane-axis')).toHaveValue('picked');
  await expect(page.getByTestId('plane-angle-input-error')).toHaveText('Its axis must lie parallel to the plane it is measured from.');
  expect(errors).toEqual([]);
});

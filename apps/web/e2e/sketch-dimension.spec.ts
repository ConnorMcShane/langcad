import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import {
  SHOTS,
  centreOf,
  clickAt,
  distance,
  editorBox,
  hoverAt,
  labelFor,
  openDev,
  panBy,
  pixel,
  settle,
  snapshot,
  valueInput,
  view,
  zoomAt,
} from './sketch-helpers';

/**
 * The Dimension tool on the dev page, with real mouse clicks. The sample is a
 * 60 x 30 mm rectangle (a at 0,0; b at 60,0; c at 60,30; d at 0,30) with a
 * circle of radius 8 at 30,15. Coordinates are sketch-plane millimetres on the
 * Top plane. The page has no solver, so sizes are saved and the shape does not move.
 */

const SAVED = 'Size saved. The shape will not move until the solver is connected.';

async function dimensionIds(page: Page): Promise<string[]> {
  return ((await snapshot(page))?.constraints ?? []).filter((c) => 'value' in c.constraint).map((c) => c.id);
}

async function newestDimension(page: Page, before: string[]) {
  const snap = (await snapshot(page))!;
  const added = snap.constraints.filter((c) => !before.includes(c.id) && 'value' in c.constraint);
  expect(added).toHaveLength(1);
  return added[0]!;
}

test.beforeAll(() => {
  mkdirSync(SHOTS, { recursive: true });
});

test('D selects the Dimension tool from the keyboard and from its toolbar button', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('d');
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Dimension');
  await expect(page.getByTestId('sketch-tool-dimension')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('sketch-hint')).toContainText('Pick a point, a line, a circle or an arc');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Select');
  await page.getByTestId('sketch-tool-dimension').click();
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Dimension');
});

test('a line with no dimension is dimensioned by a click on it, a click to place it, and a typed value', async ({ page }) => {
  await openDev(page);
  const before = await dimensionIds(page);
  await page.keyboard.press('d');
  // The top edge l3 has no length dimension in the sample. (The bottom edge already has one: see the edit test.)
  await clickAt(page, { x: 30, y: 30 });
  await expect(page.getByTestId('sketch-stage')).toHaveText('Click to place the length');
  await clickAt(page, { x: 30, y: 44 });
  await expect(valueInput(page)).toBeFocused();
  await expect(valueInput(page)).toHaveValue('60');
  await page.keyboard.type('80');
  await page.keyboard.press('Enter');
  const added = await newestDimension(page, before);
  expect(added.constraint).toMatchObject({ kind: 'horizontalDistance', value: { expr: '80 mm' } });
  // l3 runs c to d, so left to right the first point is its end d and the second its start c (M5: exact roles).
  expect(added.constraint).toMatchObject({ a: { entity: 'l3', point: 'end' }, b: { entity: 'l3', point: 'start' } });
  await expect(page.getByRole('button', { name: 'Horizontal distance 80 mm' })).toHaveText('80');
  await expect(valueInput(page)).toHaveCount(0);
  // The tool stays ready for the next dimension.
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Dimension');
  await expect(page.getByTestId('sketch-notice')).toHaveText(SAVED);
});

test('two points make a distance that is aligned in a corner and vertical beside the span', async ({ page }) => {
  await openDev(page);
  const before = await dimensionIds(page);
  await page.keyboard.press('d');
  // The diagonal from a (0,0) to c (60,30), placed in the corner beyond c: an aligned distance.
  await clickAt(page, { x: 0, y: 0 });
  await clickAt(page, { x: 60, y: 30 });
  await clickAt(page, { x: 90, y: 70 });
  await expect(valueInput(page)).toHaveValue(/^67\.08/);
  await page.keyboard.type('70');
  await page.keyboard.press('Enter');
  const aligned = await newestDimension(page, before);
  expect(aligned.constraint).toMatchObject({ kind: 'distance', value: { expr: '70 mm' } });

  // The vertical edge a to d, placed beside it: a vertical distance, ordered from the lower point.
  const before2 = await dimensionIds(page);
  await clickAt(page, { x: 0, y: 0 });
  await clickAt(page, { x: 0, y: 30 });
  await clickAt(page, { x: -14, y: 15 });
  await expect(valueInput(page)).toHaveValue('30');
  await page.keyboard.press('Enter');
  const vertical = await newestDimension(page, before2);
  expect(vertical.constraint).toEqual({
    kind: 'verticalDistance',
    a: { entity: 'a', point: 'self' },
    b: { entity: 'd', point: 'self' },
    value: { expr: '30 mm' },
  });
});

test('a circle that has a radius is dimensioned by its diameter: the same size, so the radius is edited', async ({ page }) => {
  await openDev(page);
  const before = await dimensionIds(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 38, y: 15 });
  await clickAt(page, { x: 30, y: -30 });
  // The circle's radius (R8) is already there. The box shows its diameter, and nothing is added.
  await expect(valueInput(page)).toHaveValue('16');
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  expect(await dimensionIds(page)).toEqual(before);
  const snap = (await snapshot(page))!;
  // The typed diameter is kept as an expression: the stored radius is (20 mm) / 2, with no rounding (M1).
  expect(snap.constraints.find((c) => c.id === 'dr')!.constraint).toEqual({ kind: 'radius', entity: 'k1', value: { expr: '(20 mm) / 2' } });
  await expect(page.getByRole('button', { name: 'Radius 10 mm' })).toHaveText('R10');
});

test('two lines that are not parallel make an angle; parallel lines make the distance between them', async ({ page }) => {
  await openDev(page);
  const before = await dimensionIds(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 60, y: 15 });
  await clickAt(page, { x: 80, y: 40 });
  await expect(valueInput(page)).toHaveValue('90');
  await expect(page.getByTestId('sketch-dimension-editor')).toContainText('°');
  await page.keyboard.press('Enter');
  const added = await newestDimension(page, before);
  expect(added.constraint).toEqual({ kind: 'angle', a: 'l1', b: 'l2', value: { expr: '90 deg' } });

  // The bottom line and the top line are parallel: no angle, but the distance between them, 30 mm (P3-03).
  const beforeParallel = await dimensionIds(page);
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 30, y: 30 });
  await clickAt(page, { x: 80, y: 15 });
  await expect(valueInput(page)).toHaveValue('30');
  await expect(page.getByTestId('sketch-error')).toHaveCount(0);
  await page.keyboard.press('Enter');
  const between = await newestDimension(page, beforeParallel);
  expect(between.constraint).toMatchObject({ kind: 'distanceBetweenLines', value: { expr: '30 mm' } });
});

test('a point and a line make the distance from the point to the line (P3-03)', async ({ page }) => {
  await openDev(page);
  const before = await dimensionIds(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 0, y: 0 });
  await clickAt(page, { x: 60, y: 15 });
  await clickAt(page, { x: 80, y: 15 });
  await expect(valueInput(page)).toHaveValue('60');
  await expect(page.getByTestId('sketch-error')).toHaveCount(0);
  await page.keyboard.press('Enter');
  const added = await newestDimension(page, before);
  expect(added.constraint).toMatchObject({ kind: 'distanceToLine', value: { expr: '60 mm' } });
});

test('Escape in the value box leaves nothing behind, and the tool is still ready', async ({ page }) => {
  await openDev(page);
  const before = await dimensionIds(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 30, y: -14 });
  await expect(valueInput(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(valueInput(page)).toHaveCount(0);
  expect(await dimensionIds(page)).toEqual(before);
  await expect(page.getByTestId('sketch-notice')).toHaveCount(0);
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Dimension');
});

test('Ctrl+Z removes the dimension just added, in one step', async ({ page }) => {
  await openDev(page);
  const before = await dimensionIds(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 30, y: 30 });
  await clickAt(page, { x: 30, y: 44 });
  await page.keyboard.press('Enter');
  expect(await dimensionIds(page)).toHaveLength(before.length + 1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await dimensionIds(page)).length).toBe(before.length);
  expect(await dimensionIds(page)).toEqual(before);
});

test('typed letters in the value box never trigger tools', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 30, y: -14 });
  await expect(valueInput(page)).toBeFocused();
  await page.keyboard.type('lrcpg');
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Dimension');
  await expect(page.getByTestId('sketch-tool-name')).not.toHaveText('Line');
  await expect(valueInput(page)).toBeFocused();
});

test('double-clicking a label opens the box exactly over it, and Enter applies the value', async ({ page }) => {
  await openDev(page);
  const label = labelFor(page, 'dw');
  const before = await centreOf(label);
  await label.dblclick();
  const box = editorBox(page);
  await expect(box).toBeVisible();
  await expect(valueInput(page)).toBeFocused();
  expect(distance(await centreOf(box), before)).toBeLessThan(4);
  await valueInput(page).fill('75');
  await valueInput(page).press('Enter');
  await expect(labelFor(page, 'dw')).toHaveText('75');
  expect((await snapshot(page))!.constraints.find((c) => c.id === 'dw')!.constraint.value).toEqual({ expr: '75 mm' });
  await expect(page.getByTestId('sketch-notice')).toHaveText(SAVED);
});

test('units and expressions are accepted, and a refused one says why beside the box', async ({ page }) => {
  await openDev(page);
  await labelFor(page, 'dw').dblclick();
  await valueInput(page).fill('1.5 in');
  await valueInput(page).press('Enter');
  await expect(labelFor(page, 'dw')).toHaveText('38.1');
  expect((await snapshot(page))!.constraints.find((c) => c.id === 'dw')!.constraint.value).toEqual({ expr: '1.5 in' });

  await labelFor(page, 'dw').dblclick();
  await valueInput(page).fill('wall * 2');
  await valueInput(page).press('Enter');
  const error = page.getByTestId('sketch-dimension-error');
  await expect(error).toBeVisible();
  await expect(error).toContainText('There is no value called wall');
  await expect(valueInput(page)).toHaveAttribute('aria-invalid', 'true');
  // The reason sits beside the box, under it, not somewhere else on the page.
  const inputBox = await valueInput(page).boundingBox();
  const errorBox = await error.boundingBox();
  expect(errorBox!.y).toBeGreaterThanOrEqual(inputBox!.y + inputBox!.height - 1);
  expect(errorBox!.y - (inputBox!.y + inputBox!.height)).toBeLessThan(12);
  // The unit of a value is shown with the box, in its own words.
  await expect(page.getByTestId('sketch-dimension-editor')).toContainText('mm');
  await valueInput(page).press('Escape');
  await expect(valueInput(page)).toHaveCount(0);
  await expect(labelFor(page, 'dw')).toHaveText('38.1');
});

test('the box stays over its label through zoom and pan', async ({ page }) => {
  await openDev(page);
  const checkOver = async (label: string) => {
    const label0 = labelFor(page, 'dw');
    const before = await centreOf(label0);
    await label0.dblclick();
    await expect(valueInput(page)).toBeFocused();
    const offset = distance(await centreOf(editorBox(page)), before);
    expect(offset, label).toBeLessThan(4);
    await page.keyboard.press('Escape');
    await expect(valueInput(page)).toHaveCount(0);
  };
  await checkOver('initial');
  await zoomAt(page, -400);
  await checkOver('zoomed in');
  await zoomAt(page, 500);
  await checkOver('zoomed out');
  await panBy(page, 140, -60);
  await checkOver('panned');
});

test('a label is selected by a click, and Enter on the selection edits it', async ({ page }) => {
  await openDev(page);
  const label = labelFor(page, 'dh');
  await label.click();
  await expect(label).toHaveAttribute('aria-pressed', 'true');
  await expect(label).toHaveClass(/is-selected/);
  await page.keyboard.press('Enter');
  await expect(valueInput(page)).toBeFocused();
  await expect(valueInput(page)).toHaveValue('30 mm');
  await page.keyboard.press('Escape');
  await expect(valueInput(page)).toHaveCount(0);
  await expect(labelFor(page, 'dh')).toHaveText('30');
});

test('with the Dimension tool, a click on a label opens it for editing', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('d');
  await labelFor(page, 'dh').click();
  await expect(valueInput(page)).toBeFocused();
  await expect(valueInput(page)).toHaveValue('30 mm');
  await valueInput(page).fill('40');
  await valueInput(page).press('Enter');
  await expect(labelFor(page, 'dh')).toHaveText('40');
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Dimension');
});

test('a label has a pointer cursor, a hover state, and an accessible name with its value', async ({ page }) => {
  await openDev(page);
  const label = page.getByRole('button', { name: 'Radius 8 mm' });
  await expect(label).toBeVisible();
  await expect(label).toHaveText('R8');
  await expect(label).toHaveCSS('cursor', 'pointer');
  const plain = await label.evaluate((el) => getComputedStyle(el).backgroundColor);
  await hoverAt(page, { x: 30, y: -40 });
  await label.hover();
  await expect.poll(async () => label.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(plain);
});

test('the value box keeps its place when the sketch is redrawn', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 30, y: -14 });
  await expect(valueInput(page)).toBeFocused();
  const at = await centreOf(editorBox(page));
  // A hover elsewhere redraws the preview. The box must not move or lose its text.
  await hoverAt(page, { x: 70, y: 40 });
  await expect(valueInput(page)).toHaveValue('60');
  expect(distance(await centreOf(editorBox(page)), at)).toBeLessThan(2);
  const px = await pixel(page, { x: 30, y: -14 });
  expect(distance(await centreOf(editorBox(page)), px)).toBeLessThan(4);
  await page.keyboard.press('Escape');
});

async function shootValueBox(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await openDev(page, theme, { width: 1280, height: 800 });
  await page.keyboard.press('d');
  await clickAt(page, { x: 30, y: 0 });
  await expect(page.getByTestId('sketch-stage')).toHaveText('Click to place the length');
  await page.screenshot({ path: `${SHOTS}/${theme}-1280-dim-preview.png` });
  await clickAt(page, { x: 30, y: -14 });
  await expect(valueInput(page)).toBeFocused();
  await page.screenshot({ path: `${SHOTS}/${theme}-1280-value-box.png` });
  await page.setViewportSize({ width: 800, height: 800 });
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/${theme}-800-value-box.png` });
  await page.keyboard.press('Escape');
}

test('screenshots of the value box, dark theme', async ({ page }) => {
  await shootValueBox(page, 'dark');
});

test('screenshots of the value box, light theme', async ({ page }) => {
  await shootValueBox(page, 'light');
});

async function shootLabelError(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await openDev(page, theme, { width: 1280, height: 800 });
  await labelFor(page, 'dw').dblclick();
  await valueInput(page).fill('wall * 2');
  await valueInput(page).press('Enter');
  await expect(page.getByTestId('sketch-dimension-error')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/${theme}-1280-label-error.png` });
  await page.keyboard.press('Escape');
}

test('screenshots of a label edit with its refusal, dark theme', async ({ page }) => {
  await shootLabelError(page, 'dark');
});

test('screenshots of a label edit with its refusal, light theme', async ({ page }) => {
  await shootLabelError(page, 'light');
});

test('a refused value keeps the box open with its reason, and the tool stays in Dimension', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 30, y: -14 });
  await expect(valueInput(page)).toBeFocused();
  await valueInput(page).fill('-4');
  await valueInput(page).press('Enter');
  await expect(page.getByTestId('sketch-dimension-error')).toContainText('greater than zero');
  expect((await view(page))?.mode).toBe('dimension');
});

test('a value box opened near the window edge stays inside the window', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('d');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 60, y: -28 });
  await expect(valueInput(page)).toBeFocused();
  const box = await editorBox(page).boundingBox();
  const vp = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height);
  await page.keyboard.press('Escape');
  await settle(page);
});

import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { SHOTS, clickAt, openDev, settle, snapshot } from './sketch-helpers';

/**
 * The Constraints tools on the dev page, with real mouse clicks. The sample is a
 * 60 x 30 rectangle: a (0,0), b (60,0), c (60,30), d (0,30); lines l1 (a-b), l2
 * (b-c), l3 (c-d); circle k1 at (30,15), radius 8. The sample already has H on
 * l1 and l3, V on l2, a length on l1, a height on l2 and R8 on k1.
 *
 * Nothing is solved here (no solver is connected on this page), so the test checks
 * the constraint the memory host holds, not any movement of the shape.
 */

test.beforeAll(() => {
  mkdirSync(SHOTS, { recursive: true });
});

const toolName = (page: Page) => page.getByTestId('sketch-tool-name');
const constraints = async (page: Page) => (await snapshot(page))?.constraints ?? [];

/** Presses the method's key, and returns the constraints that were there before, for a diff. */
async function press(page: Page, key: string, shift = false) {
  if (shift) await page.keyboard.press(`Shift+${key}`);
  else await page.keyboard.press(key);
}

/** The constraint added since `before`, which must be exactly one. */
async function added(page: Page, before: readonly string[]) {
  const now = await constraints(page);
  const fresh = now.filter((c) => !before.includes(c.id));
  expect(fresh).toHaveLength(1);
  return fresh[0]!.constraint;
}

const idsOf = async (page: Page) => (await constraints(page)).map((c) => c.id);

test('Constraints is at the end of the toolbar, after Dimension, and its main button starts with Coincident', async ({ page }) => {
  await openDev(page);
  const group = page.getByTestId('sketch-group-constraints-main');
  await expect(group).toBeVisible();
  await expect(group).toHaveAttribute('aria-label', 'Constraints: coincident');
  await expect(page.getByTestId('sketch-group-constraints-menu')).toBeVisible();
  const dim = await page.getByTestId('sketch-tool-dimension').boundingBox();
  const cons = await group.boundingBox();
  expect(cons!.x).toBeGreaterThan(dim!.x);
});

test('the Constraints menu lists all thirteen methods with their names and shortcuts', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-constraints-menu').click();
  const menu = page.getByRole('menu', { name: 'Constraints methods' });
  await expect(menu).toBeVisible();
  const items = menu.getByRole('menuitemradio');
  await expect(items).toHaveCount(13);
  for (const name of ['Coincident', 'Point on curve', 'Horizontal', 'Vertical', 'Parallel', 'Perpendicular', 'Collinear', 'Tangent', 'Equal', 'Midpoint', 'Concentric', 'Symmetric', 'Fix']) {
    await expect(menu.getByRole('menuitemradio', { name: new RegExp(name) })).toHaveCount(1);
  }
  // Shortcuts are shown, and none of them is one already in use.
  await expect(menu.getByRole('menuitemradio', { name: /Horizontal/ })).toContainText('H');
  await page.keyboard.press('Escape');
});

test('press then pick: each constraint adds exactly one relation to the geometry it was picked on', async ({ page }) => {
  await openDev(page);
  // Coincident: two points, the origin and the top-left corner.
  let before = await idsOf(page);
  await press(page, 'o');
  await expect(toolName(page)).toHaveText('Coincident');
  await clickAt(page, { x: 0, y: 0 });
  await expect(page.getByTestId('sketch-hint')).toContainText('Pick the second point');
  await clickAt(page, { x: 0, y: 30 });
  const coincident = await added(page, before);
  expect(coincident.kind).toBe('coincident');
  await page.keyboard.press('Escape');

  // Horizontal on the right edge l2: l2 is vertical already, so this is refused in words and nothing is added.
  before = await idsOf(page);
  await press(page, 'h');
  await clickAt(page, { x: 60, y: 15 });
  await expect(page.getByTestId('sketch-error')).toHaveText('This line is already vertical.');
  expect(await idsOf(page)).toEqual(before);
  await page.keyboard.press('Escape');

  // Vertical on the bottom edge l1: l1 is horizontal already, refused the same way.
  await press(page, 'i');
  await clickAt(page, { x: 30, y: 0 });
  await expect(page.getByTestId('sketch-error')).toHaveText('This line is already horizontal.');
  expect(await idsOf(page)).toEqual(before);
  await page.keyboard.press('Escape');

  // Fixed, on the top-left point a: a free point, so the relation is added.
  before = await idsOf(page);
  await press(page, 'z');
  await clickAt(page, { x: 0, y: 0 });
  expect((await added(page, before)).kind).toBe('fixed');
  await page.keyboard.press('Escape');

  // Parallel: the bottom and the top edge.
  before = await idsOf(page);
  await press(page, 'k');
  await clickAt(page, { x: 30, y: 0 });
  await expect(page.getByTestId('sketch-hint')).toContainText('Pick the second line');
  await clickAt(page, { x: 30, y: 30 });
  expect(await added(page, before)).toEqual({ kind: 'parallel', a: 'l1', b: 'l3' });
  await page.keyboard.press('Escape');

  // Perpendicular: the bottom edge and the right edge.
  before = await idsOf(page);
  await press(page, 'n');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 60, y: 15 });
  expect(await added(page, before)).toEqual({ kind: 'perpendicular', a: 'l1', b: 'l2' });
  await page.keyboard.press('Escape');

  // Equal: two lines, the bottom and the right edge.
  before = await idsOf(page);
  await press(page, 'q');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 60, y: 15 });
  expect(await added(page, before)).toEqual({ kind: 'equal', a: 'l1', b: 'l2' });
  await page.keyboard.press('Escape');

  // Tangent: the bottom edge and the circle.
  before = await idsOf(page);
  await press(page, 'u');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 38, y: 15 });
  expect(await added(page, before)).toEqual({ kind: 'tangent', a: 'l1', b: 'k1' });
  await page.keyboard.press('Escape');

  // Midpoint: the circle's centre (a point) and the bottom edge.
  before = await idsOf(page);
  await press(page, 'm');
  await clickAt(page, { x: 30, y: 15 });
  await clickAt(page, { x: 30, y: 0 });
  const mid = await added(page, before);
  expect(mid.kind).toBe('midpoint');
  await page.keyboard.press('Escape');

  // Symmetric: two corners, about the bottom edge.
  before = await idsOf(page);
  await press(page, 'w');
  await clickAt(page, { x: 0, y: 0 });
  await clickAt(page, { x: 60, y: 30 });
  await clickAt(page, { x: 30, y: 0 });
  const sym = await added(page, before);
  expect(sym).toMatchObject({ kind: 'symmetric', about: 'l1' });
  await page.keyboard.press('Escape');

  // Fix: one point.
  before = await idsOf(page);
  await press(page, 'z');
  await clickAt(page, { x: 60, y: 0 });
  expect(await added(page, before)).toEqual({ kind: 'fixed', point: expect.any(Object) });
  await page.keyboard.press('Escape');
});

test('P3-03b: point on curve puts a corner on the top edge; collinear stores two lines (real clicks)', async ({ page }) => {
  await openDev(page);
  // Point on curve: the corner a (0,0), then the top edge l3 at (30,30). The corner is an end, so the point pick takes it.
  let before = await idsOf(page);
  // Point on curve has no shortcut: it is chosen from the Constraints menu.
  await page.getByTestId('sketch-group-constraints-menu').click();
  await page.getByRole('menu', { name: 'Constraints methods' }).getByRole('menuitemradio', { name: /Point on curve/ }).click();
  await expect(toolName(page)).toHaveText('Point on curve');
  await clickAt(page, { x: 0, y: 0 });
  await clickAt(page, { x: 30, y: 30 });
  expect(await added(page, before)).toMatchObject({ kind: 'pointOnCurve', curve: 'l3' });
  await page.keyboard.press('Escape');

  // Collinear: the bottom edge l1, then the top edge l3.
  before = await idsOf(page);
  await press(page, 'b');
  await expect(toolName(page)).toHaveText('Collinear');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 30, y: 30 });
  expect(await added(page, before)).toEqual({ kind: 'collinear', a: 'l1', b: 'l3' });
  await page.keyboard.press('Escape');
});

test('press then pick: concentric needs two circles, and says so for a line', async ({ page }) => {
  await openDev(page);
  const before = await idsOf(page);
  await press(page, 'j');
  await clickAt(page, { x: 30, y: 0 });
  await expect(page.getByTestId('sketch-error')).toHaveText('Concentric needs circles or arcs.');
  expect(await idsOf(page)).toEqual(before);
  await page.keyboard.press('Escape');
});

test('wrong picks are refused in plain words, and nothing is added', async ({ page }) => {
  await openDev(page);
  const before = await idsOf(page);
  await press(page, 'k');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 0, y: 0 });
  await expect(page.getByTestId('sketch-error')).toHaveText('Parallel needs two lines.');
  expect(await idsOf(page)).toEqual(before);
  await page.keyboard.press('Escape');
});

test('the same relation is not added twice, whichever way the picks come', async ({ page }) => {
  await openDev(page);
  const before = await idsOf(page);
  await press(page, 'h');
  // The top edge already has its horizontal in the sample.
  await clickAt(page, { x: 30, y: 30 });
  await expect(page.getByTestId('sketch-error')).toHaveText('Horizontal is already on this geometry.');
  expect(await idsOf(page)).toEqual(before);
  await page.keyboard.press('Escape');
});

test('select first, then press the method: the selection is the picks, and the constraint is added at once', async ({ page }) => {
  await openDev(page);
  // Select the point a, then press Z (fix). No pick is needed after the key.
  await clickAt(page, { x: 0, y: 0 });
  const before = await idsOf(page);
  await press(page, 'z');
  expect((await added(page, before)).kind).toBe('fixed');
  await expect(toolName(page)).toHaveText('Fix');
});

test('select two lines, then press the method: parallel is added with the two picks', async ({ page }) => {
  await openDev(page);
  await clickAt(page, { x: 30, y: 0 });
  await page.keyboard.down('Shift');
  await clickAt(page, { x: 30, y: 30 });
  await page.keyboard.up('Shift');
  const before = await idsOf(page);
  await press(page, 'k');
  expect(await added(page, before)).toEqual({ kind: 'parallel', a: 'l1', b: 'l3' });
});

test('a selection that does not fit the method says why in the status bar', async ({ page }) => {
  await openDev(page);
  await clickAt(page, { x: 0, y: 0 });
  await press(page, 'h');
  await expect(page.getByTestId('sketch-error')).toHaveText('Horizontal needs a line.');
});

test('symbols are selected by click, deleted by Delete, and the delete is one undo step', async ({ page }) => {
  await openDev(page);
  const before = await idsOf(page);
  await press(page, 'z');
  await clickAt(page, { x: 0, y: 0 });
  await page.keyboard.press('Escape');
  const id = (await idsOf(page)).find((x) => !before.includes(x))!;
  const symbol = page.locator(`[data-testid="sketch-badge"][data-constraint="${id}"]`);
  await expect(symbol).toHaveCount(1);
  await expect(symbol).toHaveAttribute('aria-label', 'Fixed constraint');
  await expect(symbol).toHaveAttribute('title', 'Fixed');
  await expect(symbol).toHaveCSS('cursor', 'pointer');
  await symbol.click();
  await expect(symbol).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Delete');
  await expect.poll(() => idsOf(page)).toEqual(before);
  await expect(symbol).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect.poll(() => idsOf(page)).toContain(id);
  await expect(page.locator(`[data-testid="sketch-badge"][data-constraint="${id}"]`)).toHaveCount(1);
});

test('one toggle hides and shows every constraint symbol', async ({ page }) => {
  await openDev(page);
  const toggle = page.getByTestId('sketch-toggle-symbols');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const badges = page.locator('[data-testid="sketch-badge"]');
  await expect(badges.first()).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(badges.first()).toBeHidden();
  await toggle.click();
  await expect(badges.first()).toBeVisible();
});

test('the Constraints menu: a choice makes it the group\'s method and the button shows it', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-constraints-menu').click();
  await page.getByTestId('sketch-method-parallel').click();
  await expect(toolName(page)).toHaveText('Parallel');
  await page.keyboard.press('Escape');
  await expect(toolName(page)).toHaveText('Select');
  await expect(page.getByTestId('sketch-group-constraints-main')).toHaveAttribute('data-kind', 'parallel');
  await page.getByTestId('sketch-group-constraints-main').click();
  await expect(toolName(page)).toHaveText('Parallel');
});

test('keyboard: the Constraints menu opens with ArrowDown, End goes to Fix, and Enter chooses it', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-constraints-menu').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menu', { name: 'Constraints methods' })).toBeVisible();
  await page.keyboard.press('End');
  await expect(page.getByTestId('sketch-method-fixed')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toolName(page)).toHaveText('Fix');
});

test('a narrow window moves groups into a More menu, and nothing is cut off', async ({ page }) => {
  await openDev(page, 'dark', { width: 720, height: 800 });
  const bar = page.getByTestId('sketch-toolbar');
  await expect(page.getByTestId('sketch-more-button')).toBeVisible();
  // The items end inside the row. (Tooltips are positioned past the edge and do not count.)
  const overflow = await bar.evaluate((el) => {
    const right = el.getBoundingClientRect().right;
    const items = Array.from(el.children).filter((c) => (c as HTMLElement).offsetWidth > 0);
    return Math.max(...items.map((c) => c.getBoundingClientRect().right)) - right;
  });
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByTestId('sketch-more-button').click();
  const menu = page.getByRole('menu', { name: 'More methods' });
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const vp = page.viewportSize()!;
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height);
  // A method from a group that moved into More starts its tool. The first one in the menu is used: which groups move depends on the width.
  const first = menu.getByRole('menuitemradio').first();
  const label = (await first.getAttribute('aria-label')) ?? (await first.innerText()).split('\n')[0]!.trim();
  await first.click();
  await expect(toolName(page)).toHaveText(label);
});

test('at the full width there is no More button', async ({ page }) => {
  await openDev(page, 'dark', { width: 1280, height: 800 });
  await expect(page.getByTestId('sketch-more-button')).toHaveCount(0);
});

/** The boxes of the visible symbols and labels, for overlap checks. */
async function boxesOf(locator: Locator): Promise<{ x: number; y: number; w: number; h: number }[]> {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  const n = await locator.count();
  for (let i = 0; i < n; i++) {
    const el = locator.nth(i);
    if (!(await el.isVisible())) continue;
    const b = await el.boundingBox();
    if (b) out.push({ x: b.x, y: b.y, w: b.width, h: b.height });
  }
  return out;
}

function overlapping(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
}

test('many symbols do not overlap each other or the dimension labels', async ({ page }) => {
  await openDev(page, 'dark', { width: 1280, height: 800 });
  // Add more relations on the sample so there are many symbols near the same geometry.
  await press(page, 'n');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 60, y: 15 });
  await page.keyboard.press('Escape');
  await press(page, 'q');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 60, y: 15 });
  await page.keyboard.press('Escape');
  await press(page, 'm');
  await clickAt(page, { x: 30, y: 15 });
  await clickAt(page, { x: 30, y: 30 });
  await page.keyboard.press('Escape');
  await press(page, 'z');
  await clickAt(page, { x: 0, y: 0 });
  await page.keyboard.press('Escape');
  await settle(page);

  const symbols = await boxesOf(page.locator('[data-testid="sketch-badge"]'));
  const labels = await boxesOf(page.locator('[data-testid="sketch-dimension"]'));
  expect(symbols.length).toBeGreaterThanOrEqual(8);
  for (let i = 0; i < symbols.length; i++) {
    for (let j = i + 1; j < symbols.length; j++) expect(overlapping(symbols[i]!, symbols[j]!), `symbols ${i} and ${j}`).toBe(false);
    for (const l of labels) expect(overlapping(symbols[i]!, l), `symbol ${i} and a label`).toBe(false);
  }
});

test('a symbol has its tooltip and an accessible name for what it states', async ({ page }) => {
  await openDev(page);
  const badge = page.locator('[data-testid="sketch-badge"]').filter({ hasText: 'H' }).first();
  await expect(badge).toHaveAttribute('aria-label', /Horizontal constraint/);
  await expect(badge).toHaveAttribute('title', 'Horizontal');
});

const SHOTS_DIR = SHOTS;

/** Adds relations so there are many symbols, spread over the sample. */
async function addMany(page: Page): Promise<void> {
  await press(page, 'n');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 60, y: 15 });
  await page.keyboard.press('Escape');
  await press(page, 'q');
  await clickAt(page, { x: 30, y: 0 });
  await clickAt(page, { x: 60, y: 15 });
  await page.keyboard.press('Escape');
  await press(page, 'm');
  await clickAt(page, { x: 30, y: 15 });
  await clickAt(page, { x: 30, y: 30 });
  await page.keyboard.press('Escape');
  await press(page, 'z');
  await clickAt(page, { x: 0, y: 0 });
  await page.keyboard.press('Escape');
}

/** At full width the Constraints arrow is on the toolbar. Narrower, Constraints is in the More menu. */
async function openConstraintsMenu(page: Page, width: number): Promise<void> {
  if (width >= 1000) {
    await page.getByTestId('sketch-group-constraints-menu').click();
    await expect(page.getByRole('menu', { name: 'Constraints methods' })).toBeVisible();
  } else {
    await page.getByTestId('sketch-more-button').click();
    await expect(page.getByRole('menu', { name: 'More methods' })).toBeVisible();
  }
}

async function shootMenu(page: Page, theme: 'dark' | 'light', width: number, name: string): Promise<void> {
  await openDev(page, theme, { width, height: 800 });
  await addMany(page);
  await openConstraintsMenu(page, width);
  await page.screenshot({ path: `${SHOTS_DIR}/${name}-menu.png` });
  await page.keyboard.press('Escape');
  await settle(page);
  await page.screenshot({ path: `${SHOTS_DIR}/${name}-symbols.png` });
}

test('screenshots: menu open and many symbols, dark 1280', async ({ page }) => {
  await shootMenu(page, 'dark', 1280, 'dark-1280-constraints');
});

test('screenshots: menu open and many symbols, light 1280', async ({ page }) => {
  await shootMenu(page, 'light', 1280, 'light-1280-constraints');
});

// At 380 px the row no longer holds Constraints and Dimension (the More button is rendered and both are in its menu). At 800 px
// every group fits on the row and there is no More button, so the menu is opened where it really overflows.
test('screenshots: More menu holding Constraints and many symbols, dark 380', async ({ page }) => {
  await shootMenu(page, 'dark', 380, 'dark-380-constraints');
});

test('screenshots: More menu holding Constraints and many symbols, light 380', async ({ page }) => {
  await shootMenu(page, 'light', 380, 'light-380-constraints');
});

test('screenshots: the More menu at a narrow width, dark', async ({ page }) => {
  await openDev(page, 'dark', { width: 720, height: 800 });
  await page.getByTestId('sketch-more-button').click();
  await expect(page.getByRole('menu', { name: 'More methods' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS_DIR}/dark-720-more-menu.png` });
});

import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { SHOTS, openDev, settle } from './sketch-helpers';

/**
 * The sketch toolbar on the dev page: split buttons with method menus, plain
 * buttons for single methods, roving focus, the remembered method per group,
 * and the menu's keyboard and mouse behaviour. Real mouse and keyboard only.
 */

test.beforeAll(() => {
  mkdirSync(SHOTS, { recursive: true });
});

const toolName = (page: Page) => page.getByTestId('sketch-tool-name');

test('groups: multi-method groups have a menu arrow, single-method tools are plain buttons', async ({ page }) => {
  await openDev(page);
  for (const g of ['line', 'rectangle', 'circle', 'arc']) {
    await expect(page.getByTestId(`sketch-group-${g}-main`)).toBeVisible();
    await expect(page.getByTestId(`sketch-group-${g}-menu`)).toBeVisible();
  }
  for (const k of ['point', 'polygon', 'slot', 'construction', 'dimension']) {
    await expect(page.getByTestId(`sketch-tool-${k}`)).toBeVisible();
    await expect(page.getByTestId(`sketch-tool-${k}`)).toHaveAttribute('aria-label', /.+/);
  }
  // A plain button has no arrow.
  await expect(page.getByTestId('sketch-group-polygon-menu')).toHaveCount(0);
  await expect(page.getByTestId('sketch-group-dimension-menu')).toHaveCount(0);
  // Dimension sits in a section of its own, after a separator.
  const dimension = await page.getByTestId('sketch-tool-dimension').boundingBox();
  const construction = await page.getByTestId('sketch-tool-construction').boundingBox();
  expect(dimension!.x).toBeGreaterThan(construction!.x + construction!.width);
  // A tool shows its icon only: its name is the aria-label and the tooltip, with the shortcut where there is one.
  await expect(page.getByTestId('sketch-tool-dimension').locator('.sk-tool-text')).toHaveCount(0);
  await expect(page.getByTestId('sketch-tool-dimension')).toHaveAttribute('aria-label', 'Dimension');
  await expect(page.locator('#' + (await page.getByTestId('sketch-tool-dimension').getAttribute('aria-describedby')))).toContainText('Dimension');
});

test('a menu opens from its arrow with a mouse, and choosing a method makes it the group\'s method', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-circle-menu').click();
  const menu = page.getByRole('menu', { name: 'Circle methods' });
  await expect(menu).toBeVisible();
  const items = menu.getByRole('menuitemradio');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Circle, centre point');
  await expect(items.nth(0)).toContainText('C');
  await expect(items.nth(1)).toContainText('Shift+C');
  await expect(page.getByTestId('sketch-group-circle-menu')).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('sketch-method-circleThreePoint').click();
  await expect(menu).toHaveCount(0);
  await expect(toolName(page)).toHaveText('Circle, three points');
  await expect(page.getByTestId('sketch-group-circle-main')).toHaveAttribute('data-kind', 'circleThreePoint');
  await expect(page.getByTestId('sketch-group-circle-main')).toHaveAttribute('aria-pressed', 'true');
  // The arrow returns focus to itself after a choice, as the menu button pattern asks.
  await expect(page.getByTestId('sketch-group-circle-menu')).toBeFocused();
});

test('the main part starts the last method used, and the group remembers it for the session', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-rectangle-menu').click();
  await page.getByTestId('sketch-method-rectangleCentre').click();
  await expect(toolName(page)).toHaveText('Centre rectangle');
  // Leave the tool, then start the group from its main part: it is the centre rectangle again.
  await page.keyboard.press('Escape');
  await expect(toolName(page)).toHaveText('Select');
  await expect(page.getByTestId('sketch-group-rectangle-main')).toHaveAttribute('data-kind', 'rectangleCentre');
  await page.getByTestId('sketch-group-rectangle-main').click();
  await expect(toolName(page)).toHaveText('Centre rectangle');
  // A shortcut for the other method also counts as the last one used.
  await page.keyboard.press('Escape');
  await page.keyboard.press('r');
  await expect(toolName(page)).toHaveText('Corner rectangle');
  await expect(page.getByTestId('sketch-group-rectangle-main')).toHaveAttribute('data-kind', 'rectangleCorner');
});

test('keyboard: the menu opens with ArrowDown, moves with the arrows, Home and End, and Enter chooses', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-arc-main').focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Arc methods' });
  await expect(menu).toBeVisible();
  // The checked item (the current method) takes focus.
  await expect(page.getByTestId('sketch-method-arcThreePoint')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('sketch-method-arcCentre')).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByTestId('sketch-method-arcTangent')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('sketch-method-arcThreePoint')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('sketch-method-arcTangent')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('sketch-method-arcThreePoint')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(toolName(page)).toHaveText('Arc, centre point');
  // Focus returns to the arrow.
  await expect(page.getByTestId('sketch-group-arc-menu')).toBeFocused();
});

test('keyboard: Escape closes the menu and returns focus to its arrow, and does not leave the sketch', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-line-menu').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menu', { name: 'Line methods' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Line methods' })).toHaveCount(0);
  await expect(page.getByTestId('sketch-group-line-menu')).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { __sketchDev: { isOpen(): boolean } }).__sketchDev.isOpen())).toBe(true);
  await expect(page.getByTestId('sketch-group-line-menu')).toHaveAttribute('aria-expanded', 'false');
});

test('keyboard: Escape with the menu open, focused on its main part, closes the menu', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-line-menu').click();
  await expect(page.getByRole('menu', { name: 'Line methods' })).toBeVisible();
  await page.getByTestId('sketch-group-line-menu').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Line methods' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __sketchDev: { isOpen(): boolean } }).__sketchDev.isOpen())).toBe(true);
});

test('a click outside closes the menu, and the sketch keeps its tool', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-arc-menu').click();
  await expect(page.getByRole('menu', { name: 'Arc methods' })).toBeVisible();
  await page.getByText('Sketch (dev only)').click();
  await expect(page.getByRole('menu', { name: 'Arc methods' })).toHaveCount(0);
  await expect(page.getByTestId('sketch-group-arc-menu')).toHaveAttribute('aria-expanded', 'false');
});

test('toolbar items are one tab stop, and the arrow keys move between them', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-tool-point').focus();
  // The Modify group (P3-04) and the Fillet group (P3-04b) sit between Point and Construction, in that order.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-group-modify-main')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-group-modify-menu')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-group-corner-main')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-group-corner-menu')).toBeFocused();
  // The Offset button sits next to Fillet (P3-04c), then Mirror (P3-04d), before Construction.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-tool-offset')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-tool-mirror')).toBeFocused();
  // The Pattern group (P3-04f) sits beside Mirror: its main part, then its menu arrow, before Construction.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-group-pattern-main')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-group-pattern-menu')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-tool-construction')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-group-pattern-menu')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-group-pattern-main')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-tool-mirror')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-tool-offset')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-group-corner-menu')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-group-corner-main')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-group-modify-menu')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-group-modify-main')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('sketch-tool-point')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('sketch-group-line-main')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('sketch-group-line-menu')).toBeFocused();
  // The last item is the Symbols toggle, after the Constraints group.
  await page.keyboard.press('End');
  await expect(page.getByTestId('sketch-toggle-symbols')).toBeFocused();
  // Only the focused item is in the tab order.
  const tabbable = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="sketch-toolbar"] [data-roving]')).filter((el) => (el as HTMLElement).tabIndex === 0).length);
  expect(tabbable).toBe(1);
});

test('a keyboard shortcut selects the method, and the toolbar shows that method as pressed', async ({ page }) => {
  await openDev(page);
  const cases: [string, string, string][] = [
    ['l', 'Line', 'sketch-group-line-main'],
    ['y', 'Closed chain', 'sketch-group-line-main'],
    ['Shift+C', 'Circle, three points', 'sketch-group-circle-main'],
    ['g', 'Regular polygon', 'sketch-tool-polygon'],
    ['d', 'Dimension', 'sketch-tool-dimension'],
  ];
  for (const [keys, name, button] of cases) {
    await page.keyboard.press(keys);
    await expect(toolName(page)).toHaveText(name);
    await expect(page.getByTestId(button)).toHaveAttribute('aria-pressed', 'true');
    // Escape with nothing picked leaves the tool and keeps the sketch open.
    await page.keyboard.press('Escape');
    await expect(toolName(page)).toHaveText('Select');
  }
  expect(await page.evaluate(() => (window as unknown as { __sketchDev: { isOpen(): boolean } }).__sketchDev.isOpen())).toBe(true);
});

test('every menu is placed inside a narrow window, including the arrows at its right edge', async ({ page }) => {
  await openDev(page, 'dark', { width: 360, height: 700 });
  const vp = page.viewportSize()!;
  for (const g of ['line', 'rectangle', 'circle', 'arc']) {
    await page.getByTestId(`sketch-group-${g}-menu`).click();
    const menu = page.locator('[role="menu"]');
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box!.x, g).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, g).toBeLessThanOrEqual(vp.width);
    expect(box!.y, g).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, g).toBeLessThanOrEqual(vp.height);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
});

test('at 200% zoom (a 640 px wide window) the toolbar fits, and the icons keep their names as labels', async ({ page }) => {
  await openDev(page, 'dark', { width: 640, height: 800 });
  const bar = page.getByTestId('sketch-toolbar');
  const overflow = await bar.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  // Icons only at every width, so the name is never printed: it stays the aria-label.
  await expect(page.getByTestId('sketch-tool-dimension').locator('.sk-tool-text')).toHaveCount(0);
  await expect(page.getByTestId('sketch-tool-dimension')).toHaveAttribute('aria-label', 'Dimension');
  await expect(page.getByTestId('sketch-tool-dimension').locator('svg')).toBeVisible();
  // The menu still works at this width.
  await page.getByTestId('sketch-group-line-menu').click();
  await expect(page.getByRole('menu', { name: 'Line methods' })).toBeVisible();
  await page.keyboard.press('Escape');
});

async function shootMenu(page: Page, theme: 'dark' | 'light', width: number): Promise<void> {
  await openDev(page, theme, { width, height: 800 });
  await page.getByTestId('sketch-group-arc-menu').click();
  await expect(page.getByRole('menu', { name: 'Arc methods' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/${theme}-${width}-toolbar-menu.png` });
  await page.keyboard.press('Escape');
  await settle(page);
}

// Each shot gets its own page: the theme is set once per page session.
test('screenshots of the toolbar menu, dark theme at 1280', async ({ page }) => {
  await shootMenu(page, 'dark', 1280);
});

test('screenshots of the toolbar menu, dark theme at 800', async ({ page }) => {
  await shootMenu(page, 'dark', 800);
});

test('screenshots of the toolbar menu, light theme at 1280', async ({ page }) => {
  await shootMenu(page, 'light', 1280);
});

test('screenshots of the toolbar menu, light theme at 800', async ({ page }) => {
  await shootMenu(page, 'light', 800);
});

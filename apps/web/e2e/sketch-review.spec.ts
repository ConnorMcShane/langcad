import { expect, test, type Page } from '@playwright/test';
import { clickAt, centreOf, openDev, pixel, snapshot, valueInput, view, zoomAt } from './sketch-helpers';

/**
 * Checks for the review of P3-05 and P3-06, run with real mouse and keyboard input on the dev page.
 * The sample: rectangle a (0,0), b (60,0), c (60,30), d (0,30); lines l1 (a-b), l2 (b-c), l3 (c-d);
 * circle k1 at (30,15) radius 8. Its constraints: h1 (horizontal l1), h3 (horizontal l3), v2
 * (vertical l2), dw (60 mm horizontal, a to b), dh (30 mm vertical, b to c), dr (radius 8, k1).
 */

const toolName = (page: Page) => page.getByTestId('sketch-tool-name');
const idsOf = async (page: Page) => ((await snapshot(page))?.constraints ?? []).map((c) => c.id);

test.describe('H3: Enter and Space work on the toolbar while a sketch is open', () => {
  test('Enter on a focused plain button starts its tool', async ({ page }) => {
    await openDev(page);
    await page.getByTestId('sketch-tool-point').focus();
    await page.keyboard.press('Enter');
    await expect(toolName(page)).toHaveText('Point');
  });

  test('Space on a focused split button starts its method', async ({ page }) => {
    await openDev(page);
    await page.getByTestId('sketch-group-line-main').focus();
    await page.keyboard.press(' ');
    await expect(toolName(page)).toHaveText('Line');
  });

  test('Enter on a focused menu arrow opens its menu', async ({ page }) => {
    await openDev(page);
    await page.getByTestId('sketch-group-arc-menu').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu', { name: 'Arc methods' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('letter shortcuts still work after a toolbar click leaves focus on a button', async ({ page }) => {
    await openDev(page);
    await page.getByTestId('sketch-tool-point').click();
    await expect(toolName(page)).toHaveText('Point');
    await page.keyboard.press('l');
    await expect(toolName(page)).toHaveText('Line');
    await page.getByTestId('sketch-group-rectangle-main').focus();
    await page.keyboard.press('Shift+R');
    await expect(toolName(page)).toHaveText('Centre rectangle');
  });
});

test.describe('M2: geometry wins a click; symbols sit beside geometry', () => {
  test('a click on a line selects the line, even where a symbol is drawn over it', async ({ page }) => {
    await openDev(page);
    // Zoomed out, the H symbol of the bottom edge sits over the edge itself.
    await zoomAt(page, 900);
    await page.waitForTimeout(150);
    const p = await pixel(page, { x: 30, y: 0 });
    await page.mouse.click(p.x, p.y);
    await expect.poll(async () => (await view(page))?.selection ?? []).toContain('l1');
    await expect(page.locator('[data-constraint="h1"]')).not.toHaveAttribute('aria-pressed', 'true');
  });

  test('a symbol with nothing under it is selected by its click', async ({ page }) => {
    await openDev(page);
    const symbol = page.locator('[data-testid="sketch-badge"][data-constraint="h3"]');
    await symbol.click();
    await expect.poll(async () => (await view(page))?.selection ?? []).toContain('h3');
  });

  test('a fixed point symbol is beside its point, not on the corner', async ({ page }) => {
    await openDev(page);
    await page.keyboard.press('z');
    await clickAt(page, { x: 60, y: 0 });
    await page.keyboard.press('Escape');
    const id = (await idsOf(page)).find((x) => x.startsWith('c'))!;
    const symbol = page.locator(`[data-testid="sketch-badge"][data-constraint="${id}"]`);
    await expect(symbol).toHaveCount(1);
    const corner = await pixel(page, { x: 60, y: 0 });
    const centre = await centreOf(symbol);
    expect(Math.hypot(centre.x - corner.x, centre.y - corner.y)).toBeGreaterThanOrEqual(10);
  });

  test('zoomed far out, no two visible symbols overlap', async ({ page }) => {
    await openDev(page);
    for (let i = 0; i < 8; i++) await zoomAt(page, 1200);
    await page.waitForTimeout(150);
    // Crowding is decided by the placement rule (symbol-layout.ts, unit tested). Here: the drawn result never overlaps.
    const boxes = await page.locator('[data-testid="sketch-badge"]').evaluateAll((els) =>
      els.filter((el) => getComputedStyle(el).display !== 'none').map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      }),
    );
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const c = boxes[j]!;
        const overlap = a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h;
        expect(overlap, `symbols ${i} and ${j}`).toBe(false);
      }
    }
  });

  test('zoomed far out, hovering a line shows its symbol as a chip', async ({ page }) => {
    await openDev(page);
    await zoomAt(page, 1200);
    await page.waitForTimeout(150);
    const p = await pixel(page, { x: 30, y: 0 });
    await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(150);
    const symbol = page.locator('[data-testid="sketch-badge"][data-constraint="h1"]');
    await expect.poll(async () => (await symbol.boundingBox())?.width ?? 0).toBeGreaterThan(10);
  });
});

test.describe('M5: point roles and first diameter, with e2e checks of both', () => {
  test('a horizontal distance on the top edge names its exact points', async ({ page }) => {
    await openDev(page);
    const before = await idsOf(page);
    await page.keyboard.press('d');
    await clickAt(page, { x: 30, y: 30 });
    await clickAt(page, { x: 30, y: 44 });
    await expect(valueInput(page)).toBeFocused();
    await page.keyboard.press('Enter');
    const snap = (await snapshot(page))!;
    const added = snap.constraints.filter((c) => !before.includes(c.id));
    expect(added).toHaveLength(1);
    // Ordered left to right: d (the left end of l3) is a, c (the right end) is b.
    expect(added[0]!.constraint).toEqual({
      kind: 'horizontalDistance',
      a: { entity: 'l3', point: 'end' },
      b: { entity: 'l3', point: 'start' },
      value: { expr: '60 mm' },
    });
  });

  test('a first diameter on a new circle adds one diameter with the typed size', async ({ page }) => {
    await openDev(page);
    await page.keyboard.press('c');
    await clickAt(page, { x: -20, y: -20 });
    await clickAt(page, { x: -15, y: -20 });
    await page.keyboard.press('Escape');
    const before = await idsOf(page);
    await page.keyboard.press('d');
    await clickAt(page, { x: -15, y: -20 });
    await clickAt(page, { x: -30, y: -30 });
    await expect(valueInput(page)).toHaveValue('10');
    await page.keyboard.type('12');
    await page.keyboard.press('Enter');
    const snap = (await snapshot(page))!;
    const added = snap.constraints.filter((c) => !before.includes(c.id));
    expect(added).toHaveLength(1);
    expect(added[0]!.constraint).toMatchObject({ kind: 'diameter', value: { expr: '12 mm' } });
  });

  test('the same two points picked in swapped order open the existing size, and nothing is added', async ({ page }) => {
    await openDev(page);
    const before = await idsOf(page);
    await page.keyboard.press('d');
    await clickAt(page, { x: 60, y: 0 });
    await clickAt(page, { x: 0, y: 0 });
    await clickAt(page, { x: 30, y: -14 });
    await expect(valueInput(page)).toHaveValue('60');
    await page.keyboard.press('Escape');
    expect(await idsOf(page)).toEqual(before);
  });
});

test('the checked method in a menu has a tick, not only a colour', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-group-constraints-menu').click();
  await expect(page.getByTestId('sketch-method-coincident').locator('.sk-menu-tick path')).toHaveCount(1);
  await expect(page.getByTestId('sketch-method-horizontal').locator('.sk-menu-tick path')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test.describe('L1 to L4: words, labels and names', () => {
  test('L1: an empty label value is refused in the value box words, and the editor stays open', async ({ page }) => {
    await openDev(page);
    await page.getByRole('button', { name: 'Horizontal distance 60 mm' }).dblclick();
    const input = page.getByTestId('sketch-dimension-input');
    await input.fill('');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sketch-dimension-error')).toHaveText('Type a value, such as 40 mm or 1.5 in.');
    await expect(input).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Horizontal distance 60 mm' })).toBeVisible();
  });

  test('L2: after one point, the stage says a second point is needed', async ({ page }) => {
    await openDev(page);
    await page.keyboard.press('d');
    await clickAt(page, { x: 0, y: 0 });
    await expect(page.getByTestId('sketch-stage')).toHaveText('Pick a second point or a line');
    await page.keyboard.press('Escape');
  });

  test('L3: fix on the body of a line is refused in words; near an end it fixes that end', async ({ page }) => {
    await openDev(page);
    await page.keyboard.press('z');
    await clickAt(page, { x: 30, y: 0 });
    await expect(page.getByTestId('sketch-error')).toHaveText('Pick a point to fix.');
    await clickAt(page, { x: 1, y: 0 });
    await expect(page.getByTestId('sketch-error')).toHaveCount(0);
    await expect.poll(async () => (await snapshot(page))?.constraints.some((c) => c.constraint.kind === 'fixed')).toBe(true);
    await page.keyboard.press('Escape');
  });

  test('L4: a menu item is named by its method, and its shortcut is in aria-keyshortcuts', async ({ page }) => {
    await openDev(page);
    await page.getByTestId('sketch-group-constraints-menu').click();
    const item = page.getByRole('menuitemradio', { name: 'Coincident', exact: true });
    await expect(item).toHaveAttribute('aria-keyshortcuts', 'O');
    await page.keyboard.press('Escape');
  });
});

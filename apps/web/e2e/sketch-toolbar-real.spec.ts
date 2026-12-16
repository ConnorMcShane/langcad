// The sketch toolbar in the real app (not the dev page): in sketch mode, at common widths, the main tools are on screen
// in the row, and the split menus open fully on screen. A row that collapses every tool into "..." fails here.

import { expect, test, type Page } from '@playwright/test';

const MAIN_GROUPS = ['line', 'rectangle', 'circle', 'arc', 'dimension', 'constraints'] as const;

async function openSketch(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  await page.getByTestId('sketch-start').click();
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('command-toolbar')).toHaveAttribute('data-mode', 'sketch');
}

/** The box of an element, and whether it lies fully inside the viewport. */
async function onScreen(page: Page, locator: ReturnType<Page['getByTestId']>): Promise<{ ok: boolean; box: { x: number; y: number; width: number; height: number } | null }> {
  const box = await locator.boundingBox();
  const vp = page.viewportSize()!;
  if (!box || box.width <= 0) return { ok: false, box };
  const ok = box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width && box.y + box.height <= vp.height;
  return { ok, box };
}

for (const width of [1440, 1280, 1024]) {
  test(`sketch toolbar at ${width} px: the main tools are on screen and the split menus open fully`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openSketch(page);
    const row = page.getByTestId('command-toolbar');
    const rowBox = await row.boundingBox();
    expect(rowBox?.width ?? 0).toBeGreaterThan(300);

    for (const id of MAIN_GROUPS) {
      // A group with one method is a plain button; the others are split buttons with a main part.
      const main = page.getByTestId(id === 'dimension' ? 'sketch-tool-dimension' : `sketch-group-${id}-main`);
      await expect(main, `${id} is in the row`).toHaveCount(1);
      const { ok, box } = await onScreen(page, main);
      expect(ok, `${id} is on screen: ${JSON.stringify(box)}`).toBe(true);
    }

    // The Rectangle arrow opens its menu, fully on screen.
    await page.getByTestId('sketch-group-rectangle-menu').click();
    const menu = page.getByRole('menu', { name: 'Rectangle methods' });
    await expect(menu).toBeVisible();
    const menuBox = await onScreen(page, menu);
    expect(menuBox.ok, `rectangle menu is on screen: ${JSON.stringify(menuBox.box)}`).toBe(true);
    await page.keyboard.press('Escape');

    // The Constraints menu opens fully on screen too.
    await page.getByTestId('sketch-group-constraints-menu').click();
    const cmenu = page.getByRole('menu', { name: 'Constraints methods' });
    await expect(cmenu).toBeVisible();
    const cBox = await onScreen(page, cmenu);
    expect(cBox.ok, `constraints menu is on screen: ${JSON.stringify(cBox.box)}`).toBe(true);
    await page.keyboard.press('Escape');

    if (width === 1280) {
      await page.screenshot({ path: 'test-results/sketch-toolbar-real/toolbar-1280.png' });
    }
  });
}

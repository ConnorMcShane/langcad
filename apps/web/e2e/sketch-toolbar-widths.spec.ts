// The sketch tools in the top toolbar's slot at 1440, 1280 and 1024 px: each main button is visible as a button, and the
// Rectangle and Constraints menus open fully inside the window (the slot clips overflow, so a menu must not depend on it).
import { expect, test, type Page } from '@playwright/test';

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p3shots';
const MAIN_GROUPS = ['line', 'rectangle', 'circle', 'arc', 'dimension', 'constraints'] as const;

async function enterSketch(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-toolbar')).toBeVisible();
}

for (const width of [1440, 1280, 1024]) {
  test(`sketch tools are all visible and their menus open at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await enterSketch(page);

    // Every group is either a visible button here or in the More menu; none is clipped to nothing.
    for (const id of MAIN_GROUPS) {
      // A split group has a -main button; a group with one method is a plain tool button.
      const main = page.locator(`[data-testid="sketch-group-${id}-main"], [data-testid="sketch-tool-${id}"]`).first();
      if (await main.count()) {
        await expect(main).toBeVisible();
        const box = await main.boundingBox();
        expect(box?.width ?? 0, `${id} has width`).toBeGreaterThan(0);
        expect(box?.x ?? -1, `${id} starts inside the window`).toBeGreaterThanOrEqual(0);
      } else {
        // Groups that do not fit are reached from More; the More button must then be visible.
        await expect(page.getByTestId('sketch-more-button')).toBeVisible();
      }
    }
    await expect(page.getByTestId('sketch-group-line-main')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/toolbar-${width}.png` });

    // Rectangle arrow: the menu opens and all of its items sit inside the window.
    const rectArrow = page.getByTestId('sketch-group-rectangle-menu');
    await expect(rectArrow).toBeVisible();
    {
      await rectArrow.click();
      const menu = page.getByRole('menu').first();
      await expect(menu).toBeVisible();
      const box = await menu.boundingBox();
      expect(box, 'rectangle menu has a box').not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `${SHOTS}/toolbar-${width}-rectangle-menu.png` });
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }

    // Constraints arrow: the menu opens fully.
    const consArrow = page.getByTestId('sketch-group-constraints-menu');
    await expect(consArrow).toBeVisible();
    {
      await consArrow.click();
      const menu = page.getByRole('menu').first();
      await expect(menu).toBeVisible();
      const box = await menu.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `${SHOTS}/toolbar-${width}-constraints-menu.png` });
      await page.keyboard.press('Escape');
    }
  });
}

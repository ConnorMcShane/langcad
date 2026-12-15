import { expect, test, type Page } from '@playwright/test';

/** WCAG relative luminance and contrast ratio for "#rrggbb" or 0xRRGGBB values. */
function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function fromHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Not a hex colour: "${hex}"`);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function fromInt(n: number): [number, number, number] {
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const current = await page.locator('html').getAttribute('data-theme');
  if (current !== theme) await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

test.describe('shell fixes', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('e2e-shell-cleared')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('e2e-shell-cleared', '1');
      }
    });
  });

  test('the top-bar tooltip at the window edge stays inside the window', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    const button = page.getByTestId('help-button');
    await button.hover();
    const tip = button.locator('xpath=ancestor::span[contains(@class,"tip-host")]/span[@role="tooltip"]');
    const box = await tip.boundingBox();
    const width = page.viewportSize()!.width;
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(box!.x).toBeGreaterThanOrEqual(0);
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`the ${theme}-theme axis colours have at least 3:1 contrast on the viewport background`, async ({ page }) => {
      await page.goto('/');
      await expect(page.getByTestId('viewport-canvas')).toBeVisible();
      await setTheme(page, theme);
      // The live axis colours from the viewport, and the background tokens the viewport sits on.
      const snapshot = await page.evaluate(() =>
        (window as unknown as { __sketchStudio: { viewport(): { axisColors: { x: number; y: number; z: number } } } })
          .__sketchStudio.viewport(),
      );
      const bg = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return [style.getPropertyValue('--viewport-bg-top'), style.getPropertyValue('--viewport-bg-bottom')];
      });
      const backgrounds = bg.map(fromHex);
      for (const [axis, value] of Object.entries(snapshot.axisColors)) {
        for (const background of backgrounds) {
          expect(contrast(fromInt(value), background), `axis ${axis} on ${theme} background`).toBeGreaterThanOrEqual(3);
        }
      }
    });
  }

  test('the light-theme axis colours are darker than the dark-theme ones, so they read on a light background', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    await setTheme(page, 'dark');
    const dark = await page.evaluate(() =>
      (window as unknown as { __sketchStudio: { viewport(): { axisColors: Record<string, number> } } }).__sketchStudio.viewport().axisColors,
    );
    await setTheme(page, 'light');
    const light = await page.evaluate(() =>
      (window as unknown as { __sketchStudio: { viewport(): { axisColors: Record<string, number> } } }).__sketchStudio.viewport().axisColors,
    );
    for (const axis of ['x', 'y', 'z']) {
      expect(luminance(fromInt(light[axis]!))).toBeLessThan(luminance(fromInt(dark[axis]!)));
    }
  });

  test('the main app shows an empty part and no sample bodies', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    await expect(page.locator('.viewport-empty')).toContainText('Empty part');
    const bodies = await page.evaluate(
      () => (window as unknown as { __sketchStudio: { viewport(): { bodies: unknown[] } } }).__sketchStudio.viewport().bodies,
    );
    expect(bodies).toEqual([]);
  });
});

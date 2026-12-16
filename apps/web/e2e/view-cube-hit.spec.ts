import { expect, test, type Page } from '@playwright/test';

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p302';

// The view cube's 26 regions must each be the topmost element at their own centre, at any viewport height. The
// test asks the browser (elementFromPoint), so it checks what a pointer really reaches, not the geometry.

const HEIGHTS = [420, 480, 540, 600, 657, 720, 800, 900];
const WIDTH = 1440;

/**
 * The regions that face the camera, with their centres on screen. A region is visible when its outward normal, after the
 * cube's own transform, points towards the viewer (CSS z is towards the viewer). Back-facing regions are hidden and
 * are not expected to be hit.
 */
async function visibleRegionCentres(page: Page): Promise<{ key: string; x: number; y: number; facing: number }[]> {
  return page.evaluate(() => {
    const cube = document.querySelector<HTMLElement>('.cube');
    if (!cube) return [];
    const m = new DOMMatrix(getComputedStyle(cube).transform);
    // CSS matrix3d is column-major: z of a vector v is m.m13*x + m.m23*y + m.m33*z of the transformed normal row.
    const zOf = (x: number, y: number, z: number) => m.m13 * x + m.m23 * y + m.m33 * z;
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid^="cube-"]'));
    const out: { key: string; x: number; y: number; facing: number }[] = [];
    for (const b of buttons) {
      const values = b.style.transform.match(/matrix3d\(([^)]*)\)/);
      if (!values) continue;
      const v = values[1]!.split(',').map(Number);
      const nx = v[8]!;
      const ny = v[9]!;
      const nz = v[10]!;
      const facing = zOf(nx, ny, nz);
      if (facing <= 1e-6) continue;
      const r = b.getBoundingClientRect();
      out.push({ key: b.dataset.testid!.slice('cube-'.length), x: r.left + r.width / 2, y: r.top + r.height / 2, facing });
    }
    return out;
  });
}

async function topmostAt(page: Page, x: number, y: number): Promise<string | null> {
  return page.evaluate(
    ({ px, py }: { px: number; py: number }) => {
      const el = document.elementFromPoint(px, py);
      const region = el?.closest<HTMLElement>('[data-testid^="cube-"]');
      return region ? region.dataset.testid!.slice('cube-'.length) : null;
    },
    { px: x, py: y },
  );
}

test.describe('view cube hit areas', () => {
  for (const height of HEIGHTS) {
    test(`every region is the topmost element at its centre at height ${height}`, async ({ page }) => {
      await page.setViewportSize({ width: WIDTH, height });
      await page.goto('/');
      await expect(page.getByTestId('viewport-canvas')).toBeVisible();
      await expect(page.getByTestId('cube-top')).toBeVisible();
      const centres = await visibleRegionCentres(page);
      // Three faces, three edges and one corner face the camera at any standard orientation.
      expect(centres.length).toBeGreaterThanOrEqual(7);
      const wrong: string[] = [];
      for (const c of centres) {
        const hit = await topmostAt(page, c.x, c.y);
        if (hit !== c.key) wrong.push(`${c.key} -> ${hit ?? 'none'}`);
      }
      expect(wrong, `regions not topmost at their centre (height ${height})`).toEqual([]);
    });
  }
});

test.describe('view cube screenshots', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`view cube at 1440 by 900, ${theme} theme`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/');
      await expect(page.getByTestId('cube-top')).toBeVisible();
      const current = await page.locator('html').getAttribute('data-theme');
      if (current !== theme) await page.getByTestId('theme-toggle').click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.getByTestId('cube-top-front-right').hover();
      await page.screenshot({ path: `${SHOTS}/view-cube-${theme}.png` });
      const box = await page.locator('.view-cube').boundingBox();
      if (box) {
        const pad = 14;
        await page.screenshot({
          path: `${SHOTS}/view-cube-${theme}-cube.png`,
          clip: { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad },
        });
      }
    });
  }
});

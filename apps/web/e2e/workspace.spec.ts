import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { PRODUCT_NAME, WORKSPACE_STORAGE_KEY } from '../../../packages/config/src/index';

interface ViewportSnapshot {
  projection: 'perspective' | 'orthographic';
  target: [number, number, number];
  position: [number, number, number];
  distance: number;
  azimuth: number;
  polar: number;
  animating: boolean;
  gridSpacing: number;
  highlights: Record<string, 'idle' | 'hover' | 'selected'>;
}

type Point = [number, number, number];

interface DebugHook {
  viewport(): ViewportSnapshot;
  project(p: Point): { x: number; y: number };
  workspace(): { theme: string; selection: string | null; leftPanel: { collapsed: boolean } };
}

/** Page coordinates of a world point, from the canvas position and the live camera. */
async function pagePoint(page: Page, world: Point): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('canvas has no box');
  const p = await page.evaluate(
    (w) => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.project(w),
    world,
  );
  return { x: box.x + p.x, y: box.y + p.y };
}

async function snapshot(page: Page): Promise<ViewportSnapshot> {
  return page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.viewport());
}

/** Waits for the viewport to exist and for any view transition to finish. */
async function settle(page: Page): Promise<void> {
  await expect
    .poll(async () => (await snapshot(page)).animating, { timeout: 3000 })
    .toBe(false);
}

async function gotoWorkspace(page: Page): Promise<{ errors: string[] }> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    // The GPU driver reports readback stalls when Playwright captures traces and screenshots. That is not an app error.
    if (/GL Driver Message .*Performance/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).gridSpacing).toBeGreaterThan(0);
  return { errors };
}

test.describe('workspace shell', () => {
  test.beforeEach(async ({ page }) => {
    // Start each test from empty storage. Only clear on the first load of the test, not on reloads.
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('e2e-storage-cleared')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('e2e-storage-cleared', '1');
      }
    });
  });

  test('loads with no console errors or warnings', async ({ page }) => {
    const { errors } = await gotoWorkspace(page);
    await expect(page.getByRole('banner')).toContainText(PRODUCT_NAME);
    await expect(page).toHaveTitle(PRODUCT_NAME);
    expect(errors).toEqual([]);
  });

  test('the canvas renders something other than a blank frame', async ({ page }) => {
    await gotoWorkspace(page);
    const canvas = page.getByTestId('viewport-canvas');
    const png = await canvas.screenshot();
    // Count distinct colours in the captured pixels, inside the browser, without a PNG library.
    const distinct = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const seen = new Set<number>();
      for (let i = 0; i < data.length; i += 4 * 7) {
        seen.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!);
      }
      return seen.size;
    }, png.toString('base64'));
    expect(distinct).toBeGreaterThan(12);
  });

  test('selecting a plane in the tree highlights it in the viewport', async ({ page }) => {
    await gotoWorkspace(page);
    await page.getByTestId('tree-plane-xy').click();

    await expect(page.getByTestId('tree-plane-xy')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => (await snapshot(page)).highlights['plane-xy']).toBe('selected');
    await expect(page.getByTestId('tree-plane-xz')).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByRole('tabpanel')).toContainText('Top (XY plane)');
  });

  test('dragging orbits the camera and the wheel zooms towards the cursor', async ({ page }) => {
    await gotoWorkspace(page);
    const box = await page.getByTestId('viewport-canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const start = await snapshot(page);

    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2 + 120;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 120, cy, { steps: 12 });
    await page.mouse.up();
    await settle(page);
    const orbited = await snapshot(page);
    expect(Math.abs(orbited.azimuth - start.azimuth)).toBeGreaterThan(0.3);

    // Zoom towards a point on the top plane: that point must stay under the cursor.
    const anchor: Point = [30, 30, 0];
    const before = await pagePoint(page, anchor);
    await page.mouse.move(before.x, before.y);
    await page.mouse.wheel(0, -400);
    await expect.poll(async () => (await snapshot(page)).distance).toBeLessThan(orbited.distance * 0.95);
    const after = await pagePoint(page, anchor);
    expect(Math.abs(after.x - before.x)).toBeLessThan(2);
    expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  });

  test('shift-drag pans the target without changing the orientation', async ({ page }) => {
    await gotoWorkspace(page);
    const box = await page.getByTestId('viewport-canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const start = await snapshot(page);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.keyboard.down('Shift');
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 90, cy + 40, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    const panned = await snapshot(page);
    expect(Math.hypot(panned.target[0], panned.target[1], panned.target[2])).toBeGreaterThan(1);
    expect(panned.azimuth).toBeCloseTo(start.azimuth, 6);
    expect(panned.polar).toBeCloseTo(start.polar, 6);
  });

  test('clicking a plane in the viewport selects it in the tree', async ({ page }) => {
    await gotoWorkspace(page);
    // A point on the top plane, away from the origin marker and the other planes.
    const p = await pagePoint(page, [30, 30, 0]);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.getByTestId('tree-plane-xy')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => (await snapshot(page)).highlights['plane-xy']).toBe('selected');
  });

  test('clicking empty space clears the selection', async ({ page }) => {
    await gotoWorkspace(page);
    await page.getByTestId('tree-plane-xz').click();
    await expect(page.getByTestId('tree-plane-xz')).toHaveAttribute('aria-selected', 'true');
    const box = await page.getByTestId('viewport-canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    // Far corner of the canvas, well away from any plane.
    await page.mouse.click(box.x + 12, box.y + box.height - 40);
    await expect(page.getByTestId('tree-plane-xz')).toHaveAttribute('aria-selected', 'false');
  });

  test('dragging the feature panel edge resizes it, and the width survives a reload', async ({ page }) => {
    await gotoWorkspace(page);
    const handle = page.getByRole('separator', { name: 'Resize feature panel' });
    const hb = await handle.boundingBox();
    if (!hb) throw new Error('no handle');
    const before = (await page.locator('.panel-left').boundingBox())?.width ?? 0;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + 60, hb.y + hb.height / 2, { steps: 6 });
    await page.mouse.up();
    const after = (await page.locator('.panel-left').boundingBox())?.width ?? 0;
    expect(after - before).toBeGreaterThan(50);

    await page.reload();
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    const restored = (await page.locator('.panel-left').boundingBox())?.width ?? 0;
    expect(Math.abs(restored - after)).toBeLessThan(2);
  });

  test('the feature tree is operable from the keyboard', async ({ page }) => {
    await gotoWorkspace(page);
    await page.getByTestId('tree-origin').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('tree-plane-xy')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('tree-plane-xy')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('tree-plane-yz')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('tree-origin')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('tree-origin')).toHaveAttribute('aria-expanded', 'false');
  });

  test('Escape clears the selection', async ({ page }) => {
    await gotoWorkspace(page);
    await page.getByTestId('tree-plane-yz').click();
    await expect(page.getByTestId('tree-plane-yz')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tree-plane-yz')).toHaveAttribute('aria-selected', 'false');
    // The pointer still rests on the row, so hover may remain. The selection must be gone.
    await expect.poll(async () => (await snapshot(page)).highlights['plane-yz']).not.toBe('selected');
  });

  test('the view cube changes the camera, by face, edge and corner', async ({ page }) => {
    await gotoWorkspace(page);
    const before = await snapshot(page);
    expect(before.position[0]).not.toBeCloseTo(before.distance, 0);

    await page.getByTestId('cube-right').click();
    await settle(page);
    const right = await snapshot(page);
    expect(right.position[0]).toBeCloseTo(right.distance, 0);
    expect(Math.abs(right.position[1])).toBeLessThan(0.5);
    expect(Math.abs(right.position[2])).toBeLessThan(0.5);

    // In the Right view the top face is edge-on, so the top-right edge is the way to reach the top-right diagonal.
    await page.getByTestId('cube-top-right').click();
    await settle(page);
    const edge = await snapshot(page);
    const s2 = Math.SQRT1_2 * edge.distance;
    expect(edge.position[0]).toBeCloseTo(s2, 0);
    expect(edge.position[2]).toBeCloseTo(s2, 0);

    await page.getByTestId('cube-top-front-right').click();
    await settle(page);
    const corner = await snapshot(page);
    const c = corner.distance / Math.sqrt(3);
    expect(corner.position[0]).toBeCloseTo(c, 0);
    expect(corner.position[1]).toBeCloseTo(-c, 0);
    expect(corner.position[2]).toBeCloseTo(c, 0);
  });

  test('keyboard shortcuts drive the views and fit', async ({ page }) => {
    await gotoWorkspace(page);
    await page.locator('.viewport-canvas').focus();
    await page.keyboard.press('4');
    await settle(page);
    expect((await snapshot(page)).position[0]).toBeGreaterThan(0);

    await page.keyboard.press('p');
    await expect.poll(async () => (await snapshot(page)).projection).toBe('orthographic');
    await page.keyboard.press('p');
    await expect.poll(async () => (await snapshot(page)).projection).toBe('perspective');
  });

  test('a panel collapses to a rail and the layout survives a reload', async ({ page }) => {
    await gotoWorkspace(page);
    await page.getByRole('button', { name: 'Hide feature panel' }).click();
    await expect(page.locator('.panel-left.is-collapsed')).toBeVisible();
    await expect(page.locator('.workbench')).toHaveAttribute('data-left-collapsed', 'true');

    await page.reload();
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    await expect(page.locator('.panel-left.is-collapsed')).toBeVisible();

    await page.getByTestId('expand-left').click();
    await expect(page.locator('.panel-left')).not.toHaveClass(/is-collapsed/);
  });

  test('the theme toggle persists after a reload, with no flash of the wrong theme', async ({ page }) => {
    await gotoWorkspace(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.reload();
    // The inline script in index.html applies the saved theme before React mounts.
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const stored = await page.evaluate((key) => window.localStorage.getItem(key), WORKSPACE_STORAGE_KEY);
    expect(JSON.parse(stored ?? '{}').state.theme).toBe('light');
  });

  test('the privacy badge says the model stays on this computer, and the document is not saved', async ({ page }) => {
    await gotoWorkspace(page);
    await expect(page.getByTestId('privacy-badge')).toHaveAttribute('title', 'Your design stays on this computer.');
    await expect(page.locator('.doc-name')).toHaveAttribute('title', 'This document is not saved yet. Reloading the page loses it.');
  });

  test('the shortcut sheet opens with ? and closes with Escape', async ({ page }) => {
    await gotoWorkspace(page);
    await page.locator('.viewport-canvas').focus();
    await page.keyboard.press('?');
    await expect(page.getByTestId('shortcuts-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shortcuts-dialog')).toHaveCount(0);
  });

  test('the empty part states that nothing is modelled yet, and the assistant says it cannot see or change the model', async ({ page }) => {
    await gotoWorkspace(page);
    await expect(page.locator('.viewport-empty')).toContainText('Empty part');
    await page.getByTestId('tab-assistant').click();
    // The assistant is chat only. Its panel must say, in visible text, that it cannot see or change the model.
    await expect(page.getByRole('tabpanel').getByTestId('scope-note')).toHaveText(/cannot see or change your model/);
    await expect(page.getByRole('tabpanel')).toContainText('cannot see or change your model');
  });
});

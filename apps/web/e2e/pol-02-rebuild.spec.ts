// POL-02 at 1280 px, real clicks. A saved part opens and is built again: while it is rebuilt the view says so, and the
// "Empty part" text is never shown beside a feature list that is full. The browser's CPU throttling makes the rebuild
// take seconds, as it does on a busy machine.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface LocalWindow {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
  __sketchStudio: { bodies(): Record<string, { volume: number }> };
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

test('a saved part that is rebuilt after a reload is never shown as empty beside its features', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('pol-02-rebuild-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('pol-02-rebuild-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();

  // A block: a rectangle on Top, extruded 10 mm. Saved.
  await page.getByTestId('sketch-start').click();
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });

  // The CPU is throttled 25 times, then the page reloads: the part is built again, slowly.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 25 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();

  // Sample the view while it rebuilds: the "Empty part" text must not show beside the feature rows.
  const samples: { empty: boolean; rows: number; rebuilding: boolean }[] = [];
  for (let i = 0; i < 25; i++) {
    samples.push(
      await page.evaluate(() => ({
        empty: Array.from(document.querySelectorAll('.viewport-empty-title')).some((el) => (el.textContent ?? '').includes('Empty part')),
        rows: document.querySelectorAll('[data-testid^="feature-row-"]').length,
        rebuilding: document.querySelector('[data-testid="viewport-rebuilding"]') !== null,
      })),
    );
    await page.waitForTimeout(120);
  }
  expect(samples.filter((s) => s.empty && s.rows > 0)).toEqual([]);
  expect(samples.some((s) => s.rebuilding)).toBe(true);

  // Back to full speed: the block is built and the rebuilding text goes away.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies()).length), { timeout: 90_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId('viewport-rebuilding')).toHaveCount(0);
});

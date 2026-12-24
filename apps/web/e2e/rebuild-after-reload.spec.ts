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
    // Every change of the view is recorded as it happens, so no state between two samples can be missed.
    document.addEventListener('DOMContentLoaded', () => {
      const w = window as unknown as { __viewLog: Record<string, unknown>[] };
      w.__viewLog = [];
      const record = () => {
        const sk = (window as unknown as { __sketchStudio?: { bodies(): Record<string, unknown> } }).__sketchStudio;
        w.__viewLog.push({
          t: performance.now(),
          empty: Array.from(document.querySelectorAll('.viewport-empty-title')).some((el) => (el.textContent ?? '').includes('Empty part')),
          rebuilding: document.querySelector('[data-testid="viewport-rebuilding"]') !== null,
          rows: document.querySelectorAll('[data-testid^="feature-row-"]').length,
          bodies: sk ? Object.keys(sk.bodies()).length : 0,
        });
      };
      new MutationObserver(record).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
      record();
    });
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

  // The view's changes, as recorded: the "Empty part" text is never shown beside a full feature list, and the rebuilding
  // text stays until the bodies are on screen (no moment with neither).
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as { __sketchStudio: { bodies(): object } }).__sketchStudio.bodies()).length), { timeout: 90_000 }).toBeGreaterThan(0);
  const log = await page.evaluate(() => (window as unknown as { __viewLog: { empty: boolean; rebuilding: boolean; rows: number; bodies: number }[] }).__viewLog);
  expect(log.filter((s) => s.empty && s.rows > 0)).toEqual([]);
  expect(log.some((s) => s.rebuilding)).toBe(true);
  expect(log.filter((s) => s.rows > 0 && !s.rebuilding && s.bodies === 0)).toEqual([]);

  // Back to full speed: the block is built and the rebuilding text goes away.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies()).length), { timeout: 90_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId('viewport-rebuilding')).toHaveCount(0);
});

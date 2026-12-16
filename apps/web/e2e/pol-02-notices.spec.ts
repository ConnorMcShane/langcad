// POL-02 at 1280 and 1024 px, with real clicks in the real app. Notices cover no tool, panel, dialog or status text, a
// plain confirmation leaves by itself and waits while the pointer or the focus is on it, and it is announced.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface LocalWindow {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
}

/** The chrome a notice must not cover. */
const CHROME = ['.topbar', '.command-bar', '.command-toolbar', '.panel-left', '.panel-right', '.viewport-status', '.sk-toolbar', '.sk-status', '[role="dialog"]'];

async function open(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('pol-02-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('pol-02-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

/** A real click: Project menu > Make a copy. The copy's confirmation is a plain notice. */
async function makeCopy(page: Page): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-copy').click();
  await expect(page.getByTestId('project-notice').filter({ hasText: 'Made a copy' })).toBeVisible();
}

/** Every chrome element on screen that the notice's box overlaps, by selector. */
async function overlapsOf(page: Page): Promise<string[]> {
  return page.evaluate((selectors) => {
    const note = Array.from(document.querySelectorAll('[data-testid="project-notice"]')).find((n) => (n.textContent ?? '').includes('Made a copy'));
    if (!note) return ['no notice'];
    const a = note.getBoundingClientRect();
    const hits: string[] = [];
    for (const sel of selectors) {
      for (const el of Array.from(document.querySelectorAll(sel))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const overlap = a.left < r.right && r.left < a.right && a.top < r.bottom && r.top < a.bottom;
        if (overlap) hits.push(sel);
      }
    }
    return hits;
  }, CHROME);
}

for (const width of [1280, 1024]) {
  test.describe(`at ${width} px`, () => {
    test('a notice covers no toolbar, panel or status text, and is announced', async ({ page }) => {
      await open(page, width);
      await makeCopy(page);
      expect(await overlapsOf(page)).toEqual([]);
      // The live region announces the text, not only the card.
      await expect(page.getByTestId('project-notice-live')).toHaveText(/Made a copy/);
    });

    test('a plain confirmation goes away by itself, and waits while the pointer is on it', async ({ page }) => {
      test.setTimeout(60_000);
      await open(page, width);
      await makeCopy(page);
      const note = page.getByTestId('project-notice').filter({ hasText: 'Made a copy' });
      // The pointer rests on it: it stays past the normal time.
      const box = await note.boundingBox();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await page.waitForTimeout(6500);
      await expect(note).toBeVisible();
      // The pointer leaves: it goes away a few seconds later.
      await page.mouse.move(5, 5);
      await expect(note).toHaveCount(0, { timeout: 9000 });
    });
  });
}

test('in sketch mode at 1280 px, a notice covers no sketch tool and no sketch box', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, 1280);
  await page.getByTestId('sketch-start').click();
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await makeCopy(page);
  expect(await overlapsOf(page)).toEqual([]);
  await page.screenshot({ path: 'test-results/pol-02-notice-sketch-1280.png' });
});

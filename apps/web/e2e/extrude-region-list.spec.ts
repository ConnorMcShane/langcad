// POL-02 at 1280 px, real clicks. Three sketches with a closed region each. The extrude dialog lists the sketch in use
// first and folds the other sketches behind one line. A click on a region in the view, on another sketch, takes it to
// the front, so every sketch's region can still be chosen.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
interface LocalWindow {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
  __sketchStudio: { project(p: V3): Pt };
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/**
 * A real click on the part of a rectangle on z = 0 (corners a and b) that the view shows. The open extrude dialog covers the
 * left of the canvas at 1280 px, so the click goes to the first point of the rectangle that is the canvas itself, as a user
 * would click the part of the region they can see.
 */
async function clickRegionInView(page: Page, a: Pt, b: Pt): Promise<void> {
  await settleCamera(page);
  const hit = await page.evaluate(
    ({ a, b }) => {
      const h = (window as unknown as LocalWindow).__sketchStudio;
      const canvas = document.querySelector('[data-testid="viewport-canvas"]') as HTMLElement | null;
      if (!canvas) return null;
      const r = canvas.getBoundingClientRect();
      const x0 = Math.min(a.x, b.x) + 1, x1 = Math.max(a.x, b.x) - 1;
      const y0 = Math.min(a.y, b.y) + 1, y1 = Math.max(a.y, b.y) - 1;
      for (let x = x0; x <= x1; x += 1) {
        for (let y = y0; y <= y1; y += 1) {
          const c = h.project([x, y, 0]);
          if (c.x < 0 || c.y < 0 || c.x > r.width || c.y > r.height) continue;
          if (document.elementFromPoint(r.left + c.x, r.top + c.y) !== canvas) continue;
          return { x: r.left + c.x, y: r.top + c.y };
        }
      }
      return null;
    },
    { a, b },
  );
  if (!hit) throw new Error('no part of the region is in the view, outside the dialog');
  await page.mouse.move(hit.x, hit.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** A rectangle on Top, from corner a to corner b, in its own sketch. */
async function sketchRectangle(page: Page, a: Pt, b: Pt): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, a);
  await clickPlane(page, b);
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

test('the extrude dialog lists the sketch in use first and folds the other sketches; a region in the view still picks any sketch', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('pol-02-regions-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('pol-02-regions-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();

  // Three sketches, each with one closed rectangle: Sketch 1 (left), Sketch 2 (middle), Sketch 3 (right).
  await sketchRectangle(page, { x: -40, y: -20 }, { x: -25, y: -5 });
  await sketchRectangle(page, { x: -15, y: -20 }, { x: 0, y: -5 });
  await sketchRectangle(page, { x: 5, y: -20 }, { x: 20, y: -5 });

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  // The sketch in use is the most recent one (Sketch 3): one region in the list, and the other two folded.
  const main = page.locator('ul[aria-label="Sketch regions"]');
  await expect(main.locator('input[type="checkbox"]')).toHaveCount(1);
  await expect(main.locator('li').first()).toContainText('Sketch 3');
  const others = page.getByTestId('region-others');
  await expect(others.locator('summary')).toHaveText('Other sketches (2)');
  await others.locator('summary').click();
  await expect(others.locator('input[type="checkbox"]')).toHaveCount(2);

  // A real click on Sketch 1's rectangle in the view takes it. Choosing a region of another sketch starts the choice
  // again, so Sketch 1 is now the sketch in use: first in the list, checked, and the other two stay folded.
  await clickRegionInView(page, { x: -40, y: -20 }, { x: -25, y: -5 });
  await expect(main.locator('li').first()).toContainText('Sketch 1');
  await expect(main.locator('input[type="checkbox"]:checked')).toHaveCount(1);
  await expect(others.locator('summary')).toHaveText('Other sketches (2)');
  await expect(others.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  // Clicking the same region in the view again removes it.
  await clickRegionInView(page, { x: -40, y: -20 }, { x: -25, y: -5 });
  await expect(main.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  await expect(main.locator('li').first()).toContainText('Sketch 3');
});

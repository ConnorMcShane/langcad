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

/** A real click on a point of the 3D view, at the plane z = 0 (the top of the sketches). */
async function clickWorld(page: Page, p: V3): Promise<void> {
  await settleCamera(page);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  const c = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.project(q), p);
  const x = box!.x + c.x;
  const y = box!.y + c.y;
  // The point must be the canvas itself, not the dialog box or another control on top of it.
  const top = await page.evaluate(([px, py]: number[]) => document.elementFromPoint(px!, py!)?.getAttribute('data-testid') ?? '', [x, y]);
  expect(top, 'the view point is covered').toBe('viewport-canvas');
  await page.mouse.move(x, y);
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
  await clickWorld(page, [-32, -12, 0]);
  await expect(main.locator('li').first()).toContainText('Sketch 1');
  await expect(main.locator('input[type="checkbox"]:checked')).toHaveCount(1);
  await expect(others.locator('summary')).toHaveText('Other sketches (2)');
  await expect(others.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  // Clicking the same region in the view again removes it.
  await clickWorld(page, [-32, -12, 0]);
  await expect(main.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  await expect(main.locator('li').first()).toContainText('Sketch 3');
});

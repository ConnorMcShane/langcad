// P5-01: offset planes, with real clicks at 1280 px. A plane 20 mm above Top carries a 10 x 10 sketch; the sketch extrudes
// 5 mm as a new body (500 mm3, between z 20 and 25). The distance changed to 30 mm moves the body; the plane survives a
// save and a reload. A plane from a face moves when that body changes. A plane in use is not deleted silently.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
type Hook = {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
  __sketchStudio: {
    project(p: V3): Pt;
    bodies(): Record<string, { volume: number; bounds: { min: V3; max: V3 } }>;
    modelling(): { planes: Map<string, { origin: V3 }>; document: { features: { id: string; name: string; kind: string }[] } };
  };
};

async function openApp(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('p5-01-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('p5-01-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

async function clickSketchPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hook).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** A real click on a point of the 3D view. */
async function clickWorld(page: Page, p: V3): Promise<void> {
  await settleCamera(page);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  const c = await page.evaluate((q) => (window as unknown as Hook).__sketchStudio.project(q), p);
  await page.mouse.click(box!.x + c.x, box!.y + c.y);
}

async function bodies(page: Page) {
  return page.evaluate(() => (window as unknown as Hook).__sketchStudio.bodies());
}

async function planeZ(page: Page, name: string): Promise<number | undefined> {
  return page.evaluate((n) => {
    const m = (window as unknown as Hook).__sketchStudio.modelling();
    const f = m.document.features.find((x) => x.name === n);
    return f ? m.planes.get(f.id)?.origin[2] : undefined;
  }, name);
}

/** New offset plane: OK with the defaults (From Top, 20 mm), or with the given distance. */
async function newPlane(page: Page, distance?: string): Promise<void> {
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  if (distance !== undefined) await page.getByTestId('plane-distance').fill(distance);
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
}

test('an offset plane 20 mm above Top carries a 10 x 10 sketch: a 5 mm extrude is 500 mm3 between z 20 and 25; 30 mm moves it; it survives a reload', async ({ page }) => {
  test.setTimeout(240_000);
  await openApp(page);

  await newPlane(page);
  await expect(page.getByRole('button', { name: 'Plane 1', exact: true })).toBeVisible();
  await expect.poll(() => planeZ(page, 'Plane 1')).toBeCloseTo(20, 6);

  // A 10 x 10 square on the plane: pick the plane in the feature list, then two corners.
  await page.getByTestId('sketch-start').click();
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: 0, y: 0 });
  await clickSketchPlane(page, { x: 10, y: 10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

  await expect.poll(async () => Object.values(await bodies(page))[0]?.volume ?? 0).toBeCloseTo(500, 1);
  const first = Object.values(await bodies(page))[0]!;
  expect(first.bounds.min[2]).toBeCloseTo(20, 4);
  expect(first.bounds.max[2]).toBeCloseTo(25, 4);

  // The plane's distance becomes 30 mm: the body follows.
  await page.getByRole('button', { name: 'Plane 1', exact: true }).dblclick();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-distance').fill('30 mm');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => Object.values(await bodies(page))[0]?.bounds.min[2] ?? 0).toBeCloseTo(30, 4);
  const moved = Object.values(await bodies(page))[0]!;
  expect(moved.bounds.max[2]).toBeCloseTo(35, 4);
  expect(moved.volume).toBeCloseTo(500, 1);

  // Save, reload: the plane, its distance and the body are still there.
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Plane 1', exact: true })).toBeVisible();
  await expect.poll(() => planeZ(page, 'Plane 1')).toBeCloseTo(30, 6);
  await expect.poll(async () => Object.values(await bodies(page))[0]?.bounds.min[2] ?? 0, { timeout: 30_000 }).toBeCloseTo(30, 4);
});

test('a plane from a face of a body moves when the body changes; a plane in use is not deleted silently', async ({ page }) => {
  test.setTimeout(300_000);
  await openApp(page);

  // A block: a 10 x 10 square extruded 5 mm as a new body, from the Top plane 20 mm up.
  await newPlane(page);
  await page.getByTestId('sketch-start').click();
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: 0, y: 0 });
  await clickSketchPlane(page, { x: 10, y: 10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await page.getByTestId('new-extrude').click();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect.poll(async () => Object.values(await bodies(page))[0]?.bounds.max[2] ?? 0).toBeCloseTo(25, 4);

  // A plane from the block's top face (z 25), 5 mm above it: the face is picked in the view.
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-pick-face').click();
  await clickWorld(page, [5, 5, 25]);
  await expect(page.getByTestId('plane-base')).toHaveValue('face');
  await page.getByTestId('plane-name').fill('Above block');
  await page.getByTestId('plane-distance').fill('5 mm');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(() => planeZ(page, 'Above block')).toBeCloseTo(30, 6);

  // The block's distance becomes 8 mm: its top moves to z 28, and the plane above it moves with it.
  await page.getByRole('list', { name: 'Features in order' }).getByRole('button', { name: 'Extrude 1', exact: true }).dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('8 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => planeZ(page, 'Above block')).toBeCloseTo(33, 4);

  // A plane in use: deleting Plane 1 says which feature uses it (the sketch on it), and "Keep it" loses nothing.
  await page.getByRole('button', { name: 'Delete Plane 1' }).click();
  await expect(page.getByText('Sketch 1 uses this feature, so it is deleted too.')).toBeVisible();
  await page.getByRole('button', { name: 'Keep it' }).click();
  const features = page.getByRole('list', { name: 'Features in order' });
  await expect(features.getByRole('button', { name: 'Plane 1', exact: true })).toBeVisible();
  await expect(features.getByRole('button', { name: 'Sketch 1', exact: true })).toBeVisible();
  await expect(features.getByRole('button', { name: 'Extrude 1', exact: true })).toBeVisible();
  expect(Object.keys(await bodies(page)).length).toBeGreaterThan(0);
});

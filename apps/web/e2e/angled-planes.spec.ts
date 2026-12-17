// Angled planes (P5-01c) with real clicks at 1280 px. A plane turns 45 degrees about the origin X axis from Top; a 10 x 10
// square on it extrudes 5 mm to 500 mm3. Its angle is changed to 30 degrees in the dialog, the plane survives a save and a
// reload, and the Angle method's fields refuse what they must.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
type Hook = {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
  __sketchStudio: {
    bodies(): Record<string, { volume: number; bounds: { min: V3; max: V3 } }>;
    modelling(): { planes: Map<string, { normal: V3; origin: V3 }>; document: { features: { id: string; name: string; kind: string }[] } };
  };
};

async function openApp(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('angled-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('angled-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

async function normalOf(page: Page, name: string): Promise<V3 | undefined> {
  return page.evaluate((n) => {
    const m = (window as unknown as Hook).__sketchStudio.modelling();
    const f = m.document.features.find((x) => x.name === n);
    return f ? m.planes.get(f.id)?.normal : undefined;
  }, name);
}

async function clickSketchPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hook).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

test('an angled plane about the origin X axis: 45 degrees from Top, a 10 x 10 x 5 extrude on it is 500 mm3; the angle changes in the dialog; save and reload keep it', async ({ page }) => {
  test.setTimeout(300_000);
  await openApp(page);

  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-method-angle').click();
  await page.getByTestId('plane-axis').selectOption('origin:X');
  await page.getByTestId('plane-angle').fill('45 deg');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  const n45 = await normalOf(page, 'Plane 1');
  expect(n45![1]).toBeCloseTo(-Math.SQRT1_2, 4);
  expect(n45![2]).toBeCloseTo(Math.SQRT1_2, 4);

  // A 10 x 10 square on the plane, then a 5 mm extrude as a new body.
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
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(async () => Object.values(await page.evaluate(() => (window as unknown as Hook).__sketchStudio.bodies()))[0]?.volume ?? 0).toBeCloseTo(500, 1);

  // The angle becomes 30 degrees: the normal turns with it.
  await page.getByRole('button', { name: 'Plane 1', exact: true }).dblclick();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await expect(page.getByTestId('plane-method-angle')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('plane-angle').fill('30 deg');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => (await normalOf(page, 'Plane 1'))?.[1] ?? 0).toBeCloseTo(-0.5, 3);

  // A refused change is shown beside the field, and the dialog stays open. The Z axis is not offered for a Top base (it does
  // not lie in it), so the refusal comes from an angle of zero.
  await page.getByRole('button', { name: 'Plane 1', exact: true }).dblclick();
  await page.getByTestId('plane-angle').fill('0 deg');
  await expect(page.getByTestId('plane-angle-input-error')).toHaveText('The angle must not be zero.');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await expect(page.getByTestId('plane-angle-input-error')).toHaveText('The angle must not be zero.');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);

  // Save and reload: the plane and its 30 degree angle are still there.
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Plane 1', exact: true })).toBeVisible();
  await expect.poll(async () => (await normalOf(page, 'Plane 1'))?.[1] ?? 0, { timeout: 30_000 }).toBeCloseTo(-0.5, 3);
});

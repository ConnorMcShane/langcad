// Offset planes are picked in the view like the origin planes and flat faces: the nearest one first. A plane alone under
// the pointer, a plane in front of an origin plane, and a body face in front of a plane each take the pick they should.
// A hidden plane is not pickable, and a double-click on a plane opens its dialog. Real clicks at 1280 px.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Px = { x: number; y: number };
type Depths = { offset: number | null; origin: number | null; body: number | null; item: { kind: string; featureId?: string } | null };
type Hook = {
  __sketchStudio: {
    pickDepths(x: number, y: number): Depths;
    project(p: number[]): Px;
    viewport(): { selection: string[] };
    modelling(): { document: { features: { id: string; name: string; kind: string }[] } };
  };
  __sketchMode: { frame(): { origin: number[] } | null };
};

async function openApp(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('offset-pick-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('offset-pick-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  await settleCamera(page);
}

async function newPlane(page: Page, distance: string): Promise<void> {
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-distance').fill(distance);
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
}

async function planeId(page: Page, name: string): Promise<string> {
  return page.evaluate((n) => (window as unknown as Hook).__sketchStudio.modelling().document.features.find((f) => f.name === n)!.id, name);
}

/** The first pixel of the canvas (on a 14 px grid) whose pick candidates satisfy the test. Reads them in one call. */
async function findPixel(page: Page, want: 'planeAlone' | 'planeInFrontOfOrigin' | 'bodyInFrontOfPlane'): Promise<Px | null> {
  await settleCamera(page);
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  return page.evaluate(
    ({ w, h, want }) => {
      const hook = (window as unknown as Hook).__sketchStudio;
      for (let y = 14; y < h - 14; y += 14) {
        for (let x = 14; x < w - 14; x += 14) {
          const d = hook.pickDepths(x, y);
          const ok =
            want === 'planeAlone'
              ? d.offset !== null && d.origin === null && d.body === null
              : want === 'planeInFrontOfOrigin'
                ? d.offset !== null && d.origin !== null && d.offset < d.origin && (d.body === null || d.offset < d.body)
                : d.body !== null && d.offset !== null && d.body < d.offset && d.item?.kind === 'face';
          if (ok) return { x, y };
        }
      }
      return null;
    },
    { w: box!.width, h: box!.height, want },
  );
}

async function clickAt(page: Page, p: Px): Promise<void> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  await page.mouse.click(box!.x + p.x, box!.y + p.y);
}

async function selectionOf(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as Hook).__sketchStudio.viewport().selection);
}

test('a plane alone under the pointer is picked in the view, and Sketch uses it', async ({ page }) => {
  test.setTimeout(240_000);
  await openApp(page);
  await newPlane(page, '20 mm');
  const id = await planeId(page, 'Plane 1');

  const px = await findPixel(page, 'planeAlone');
  expect(px, 'a pixel where only Plane 1 is under the pointer').not.toBeNull();
  await clickAt(page, px!);
  await expect.poll(() => selectionOf(page)).toContain(`plane:${id}`);

  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  const frame = await page.evaluate(() => (window as unknown as Hook).__sketchMode.frame());
  expect(frame!.origin[2]).toBeCloseTo(20, 4);
  await page.keyboard.press('Escape');
});

test('a plane in front of an origin plane is picked, not the origin plane behind it', async ({ page }) => {
  test.setTimeout(240_000);
  await openApp(page);
  await newPlane(page, '20 mm');
  const id = await planeId(page, 'Plane 1');

  const px = await findPixel(page, 'planeInFrontOfOrigin');
  expect(px, 'a pixel where Plane 1 is in front of an origin plane').not.toBeNull();
  await clickAt(page, px!);
  await expect.poll(() => selectionOf(page)).toEqual([`plane:${id}`]);
});

test('a body face in front of a plane is picked, and the plane behind it is not', async ({ page }) => {
  test.setTimeout(300_000);
  await openApp(page);
  // A 10 x 10 block, 5 mm thick, on a plane 20 mm above Top: its top face (z 25) is in front of the plane (z 20).
  await newPlane(page, '20 mm');
  await page.getByTestId('sketch-start').click();
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  // The block is centred on the plane's origin, so it lies inside Plane 1's 100 mm square.
  const first = await page.evaluate(() => (window as unknown as { __sketchMode: { planeToPixel(p: Px): Px | null } }).__sketchMode.planeToPixel({ x: -5, y: -5 }));
  const second = await page.evaluate(() => (window as unknown as { __sketchMode: { planeToPixel(p: Px): Px | null } }).__sketchMode.planeToPixel({ x: 5, y: 5 }));
  // planeToPixel gives page coordinates.
  for (const p of [first!, second!]) {
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.up();
  }
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await page.getByTestId('new-extrude').click();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(async () => page.evaluate(() => Object.values((window as unknown as { __sketchStudio: { bodies(): Record<string, { bounds: { max: number[] } }> } }).__sketchStudio.bodies())[0]?.bounds.max[2] ?? 0)).toBeCloseTo(25, 3);

  // The block's top face centre (its top is z 25) lies in front of Plane 1 (z 20) from this view.
  await settleCamera(page);
  const top = await page.evaluate(() => {
    const b = Object.values((window as unknown as { __sketchStudio: { bodies(): Record<string, { bounds: { min: number[]; max: number[] } }> } }).__sketchStudio.bodies())[0]!.bounds;
    return [(b.min[0]! + b.max[0]!) / 2, (b.min[1]! + b.max[1]!) / 2, b.max[2]!];
  });
  // Edges win over faces near them, and the origin plane through the centre ties with the top face there, so the first
  // point of the top face that picks the face in front of the plane is used.
  const px = await page.evaluate((c: number[]) => {
    const hook = (window as unknown as Hook & { __sketchStudio: { project(p: number[]): Px } }).__sketchStudio;
    for (let x = -4; x <= 4; x += 0.5) {
      for (let y = -4; y <= 4; y += 0.5) {
        const p = hook.project([c[0]! + x, c[1]! + y, c[2]!]);
        const d = hook.pickDepths(p.x, p.y);
        // Body topology (a face, or an edge or vertex of the block, which the small block shows everywhere) in front of the plane.
        if (d.body !== null && d.offset !== null && d.body < d.offset && d.item !== null && d.item.kind !== 'reference' && d.item.kind !== 'offsetPlane') return p;
      }
    }
    return null;
  }, top);
  if (!px) {
    const dbg = await page.evaluate((c: number[]) => {
      const hook = (window as unknown as Hook & { __sketchStudio: { project(p: number[]): Px } }).__sketchStudio;
      const p = hook.project(c);
      return { top: c, p, d: hook.pickDepths(p.x, p.y) };
    }, top);
    throw new Error('no face pixel ' + JSON.stringify(dbg));
  }
  await clickAt(page, px!);
  await expect.poll(async () => (await selectionOf(page)).some((k) => /^(face|edge|vertex):/.test(k))).toBe(true);
  expect((await selectionOf(page)).some((k) => k.startsWith('plane:'))).toBe(false);
});

test('a hidden plane is not pickable, and a double-click on a plane opens its dialog', async ({ page }) => {
  test.setTimeout(240_000);
  await openApp(page);
  await newPlane(page, '20 mm');
  const id = await planeId(page, 'Plane 1');
  const px = await findPixel(page, 'planeAlone');
  expect(px).not.toBeNull();

  await page.getByTestId(`plane-visible-${id}`).click();
  await settleCamera(page);
  await clickAt(page, px!);
  expect((await selectionOf(page)).some((k) => k.startsWith('plane:'))).toBe(false);
  await page.getByTestId(`plane-visible-${id}`).click();
  await settleCamera(page);

  await page.mouse.dblclick((await page.getByTestId('viewport-canvas').boundingBox())!.x + px!.x, (await page.getByTestId('viewport-canvas').boundingBox())!.y + px!.y);
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await expect(page.getByTestId('plane-name')).toHaveValue('Plane 1');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
});

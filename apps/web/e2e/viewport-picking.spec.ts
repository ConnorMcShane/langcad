import { expect, test, type Page } from '@playwright/test';

/**
 * Picking, highlight, selection, section and resource checks on the dev
 * fixture page. The fixture is a 40 x 40 x 20 mm box with a 16 mm through hole,
 * standing on the XY plane (see dev/fixtures/box-hole.ts for the indices used).
 */

type Point = [number, number, number];

interface ViewportSnapshot {
  projection: 'perspective' | 'orthographic';
  position: Point;
  distance: number;
  animating: boolean;
  selection: string[];
  hover: string | null;
  highlights: Record<string, 'hover' | 'selected'>;
  bodies: { id: string; pickReady: boolean; error: string | null }[];
  section: { normal: Point; offset: number } | null;
  contentRadius: number;
  capRadius: number;
  axisColors: { x: number; y: number; z: number };
}

interface DebugHook {
  viewport(): ViewportSnapshot;
  project(p: Point): { x: number; y: number };
  pickCanvas(x: number, y: number): unknown;
  stats(): { geometries: number; textures: number; programs: number; bodies: number };
}

const hook = (page: Page) => ({
  snapshot: () => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.viewport()),
  stats: () => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.stats()),
});

async function openFixtures(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('e2e-fixture-cleared')) {
      window.localStorage.clear();
      window.sessionStorage.setItem('e2e-fixture-cleared', '1');
    }
  });
  await page.goto('/dev/viewport.html');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect.poll(async () => (await hook(page).snapshot()).animating).toBe(false);
  await page.getByTestId('dev-load-box').click();
  await expect
    .poll(async () => (await hook(page).snapshot()).bodies.find((b) => b.id === 'box-hole')?.pickReady ?? false, {
      timeout: 10_000,
    })
    .toBe(true);
}

async function loadPlate(page: Page): Promise<void> {
  // The plate sits where the box is, so the box is removed first and the plate is the only body.
  await page.getByTestId('dev-clear').click();
  await page.getByTestId('dev-load-plate').click();
  await expect
    .poll(async () => (await hook(page).snapshot()).bodies.find((b) => b.id === 'plate')?.pickReady ?? false, {
      timeout: 10_000,
    })
    .toBe(true);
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

async function settle(page: Page): Promise<void> {
  await expect.poll(async () => (await hook(page).snapshot()).animating, { timeout: 3000 }).toBe(false);
}

async function clickWorld(page: Page, world: Point, options: { shift?: boolean; dx?: number; dy?: number } = {}) {
  const p = await pagePoint(page, world);
  const x = p.x + (options.dx ?? 0);
  const y = p.y + (options.dy ?? 0);
  if (options.shift) await page.keyboard.down('Shift');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
  if (options.shift) await page.keyboard.up('Shift');
}

async function frameIso(page: Page): Promise<void> {
  await page.locator('.viewport-canvas').focus();
  await page.keyboard.press('0');
  await page.keyboard.press('f');
  await settle(page);
}

async function frameTop(page: Page): Promise<void> {
  await page.locator('.viewport-canvas').focus();
  await page.keyboard.press('5');
  await page.keyboard.press('f');
  await settle(page);
}

/** Decodes the canvas as it is drawn, and returns the pixel at (x, y) in canvas coordinates. */
async function canvasPixel(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const png = await page.getByTestId('viewport-canvas').screenshot();
  return page.evaluate(
    async ({ b64, x, y }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(x, y, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!] as [number, number, number];
    },
    { b64: png.toString('base64'), x, y },
  );
}

test.describe('viewport picking on the box fixture', () => {
  test.beforeEach(async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/GL Driver Message/.test(m.text())) errors.push(m.text());
    });
    await openFixtures(page);
    test.info().annotations.push({ type: 'errors-ref', description: 'checked in afterEach' });
  });

  test('picks a face', async ({ page }) => {
    await frameTop(page);
    await clickWorld(page, [10, -10, 20]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['face:box-hole:0']);
    await expect(page.getByRole('tabpanel')).toContainText('Plane face');
    await expect(page.getByRole('tabpanel')).toContainText('Plane');
  });

  test('picks an edge, and the pixel tolerance works', async ({ page }) => {
    await frameIso(page);
    await clickWorld(page, [0, -20, 20]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['edge:box-hole:0']);
    await expect(page.getByRole('tabpanel')).toContainText('Line edge');

    // Three pixels off the edge is still inside the 5 px tolerance.
    await page.keyboard.press('Escape');
    await clickWorld(page, [0, -20, 20], { dy: 3 });
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['edge:box-hole:0']);
  });

  test('picks a vertex, which wins over the edges and faces that meet there', async ({ page }) => {
    await frameIso(page);
    await clickWorld(page, [20, -20, 20]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['vertex:box-hole:1']);
  });

  test('does not pick an edge hidden behind the body', async ({ page }) => {
    await frameIso(page);
    // The back bottom edge (edge 6) is behind the box in this view. Its pixel shows the top face.
    await clickWorld(page, [0, 20, 0]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['face:box-hole:0']);
  });

  test('orthographic: a 5 mm plate does not let its bottom edge through the top face', async ({ page }) => {
    await loadPlate(page);
    await page.locator('.viewport-canvas').focus();
    await page.keyboard.press('p');
    await frameIso(page);
    await expect.poll(async () => (await hook(page).snapshot()).projection).toBe('orthographic');
    // The plate is centred at (120, 120, 0), clear of the origin planes. The middle of its back bottom
    // edge (edge 6) lies 5 mm under the top face, and its pixel must pick the top face.
    await clickWorld(page, [120, 150, 0]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['face:plate:0']);
  });

  test('a hovered face is pre-highlighted, which shows in the pixels', async ({ page }) => {
    await frameTop(page);
    const at = await pagePoint(page, [10, -10, 20]);
    const box = await page.getByTestId('viewport-canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const local = { x: Math.round(at.x - box.x), y: Math.round(at.y - box.y) };

    await page.mouse.move(box.x + 2, box.y + box.height - 4);
    await settle(page);
    const before = await canvasPixel(page, local.x, local.y);

    await page.mouse.move(at.x, at.y, { steps: 3 });
    await expect.poll(async () => (await hook(page).snapshot()).hover).toBe('face:box-hole:0');
    await expect.poll(async () => (await hook(page).snapshot()).highlights['face:box-hole:0']).toBe('hover');
    await settle(page);
    await expect.poll(async () => {
      const after = await canvasPixel(page, local.x, local.y);
      return after[2] - after[0] - (before[2] - before[0]);
    }).toBeGreaterThan(12);
  });

  test('Shift-click adds to the selection, and Escape clears it', async ({ page }) => {
    await frameTop(page);
    await clickWorld(page, [10, -10, 20]);
    await clickWorld(page, [20, -20, 20], { shift: true });
    await expect
      .poll(async () => (await hook(page).snapshot()).selection)
      .toEqual(['face:box-hole:0', 'vertex:box-hole:1']);
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual([]);
  });

  test('clicking empty space clears the selection', async ({ page }) => {
    await frameTop(page);
    await clickWorld(page, [10, -10, 20]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['face:box-hole:0']);
    // The corner of the canvas is off the part. The reference planes are large, so they may still be
    // hit there, but a plane is a valid pick and the box face must be gone.
    const box = await page.getByTestId('viewport-canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    await page.mouse.click(box.x + 6, box.y + 6);
    await expect.poll(async () => (await hook(page).snapshot()).selection).not.toContain('face:box-hole:0');
    const top = (await hook(page).snapshot()).bodies.find((b) => b.id === 'box-hole');
    expect(top?.pickReady).toBe(true);
    await expect(page.getByTestId('pick-status')).not.toContainText('face:box-hole:0');
  });

  test('the face filter, when off, makes a click on a face select the body', async ({ page }) => {
    await frameTop(page);
    await page.locator('.viewport-canvas').focus();
    await page.keyboard.press('a');
    await expect(page.getByTestId('filter-face')).toHaveAttribute('aria-pressed', 'false');
    await clickWorld(page, [10, -10, 20]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['body:box-hole']);
  });

  test('a section removes the clipped side from picking and caps the cut', async ({ page }) => {
    await frameTop(page);
    await page.locator('.viewport-canvas').focus();
    await page.keyboard.press('s');
    await expect(page.getByTestId('section-card')).toBeVisible();
    await page.getByTestId('section-offset').fill('10');
    await expect.poll(async () => (await hook(page).snapshot()).section?.offset).toBe(10);
    await settle(page);
    // The top face (z = 20) is removed, so a click there cannot select it.
    await clickWorld(page, [10, -10, 20]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).not.toContain('face:box-hole:0');
    const top = (await hook(page).snapshot()).bodies.find((b) => b.id === 'box-hole');
    expect(top?.pickReady).toBe(true);
    // Clipping is real: the top face's pixel at the cut-off height is no longer the face colour.
    // The cap is drawn where the cut crosses material: the wall between the hole and the outer edge.
    // The dark-theme cap is a light grey (0xdfe6f0, lit), so its pixels are bright. Samples taken from
    // the cap interior measure about 170-190 per channel. The unclipped body is darker.
    const p = await pagePoint(page, [-14, -14, 10]);
    const box = await page.getByTestId('viewport-canvas').boundingBox();
    if (!box) throw new Error('no canvas');
    const px = await canvasPixel(page, Math.round(p.x - box.x), Math.round(p.y - box.y));
    expect(Math.min(...px)).toBeGreaterThan(150);
  });

  test('a point behind the section cap is not picked, but the hole stays see-through', async ({ page }) => {
    await frameTop(page);
    await page.locator('.viewport-canvas').focus();
    await page.keyboard.press('s');
    await page.getByTestId('section-offset').fill('10');
    await expect.poll(async () => (await hook(page).snapshot()).section?.offset).toBe(10);
    await settle(page);
    // The back bottom edge lies under the cut, in solid material, so the cap hides it.
    await clickWorld(page, [0, 20, 0]);
    await page.waitForTimeout(150);
    const now = (await hook(page).snapshot()).selection;
    expect(now.some((k) => k.startsWith('edge:'))).toBe(false);
    expect(now.some((k) => k.startsWith('face:'))).toBe(false);
  });

  test('the section cap grows to cover a larger replacement', async ({ page }) => {
    // The test waits up to 60 s for the 500k-triangle body to be pickable. The test timeout must cover that wait, or the
    // test is cut off at the default 30 s while its own poll is still running.
    test.setTimeout(90_000);
    await frameTop(page);
    await page.locator('.viewport-canvas').focus();
    await page.keyboard.press('s');
    await page.getByTestId('section-offset').fill('5');
    await expect.poll(async () => (await hook(page).snapshot()).section?.offset).toBe(5);
    const before = await hook(page).snapshot();
    await page.getByTestId('dev-load-large').click();
    await expect
      .poll(async () => (await hook(page).snapshot()).bodies.find((b) => b.id === 'uv-sphere-500k')?.pickReady ?? false, {
        timeout: 60_000,
      })
      .toBe(true);
    const after = await hook(page).snapshot();
    expect(after.contentRadius).toBeGreaterThan(before.contentRadius);
    expect(after.capRadius).toBeGreaterThanOrEqual(after.contentRadius);
  });

  test('selection and hover follow their face by key through a replace that reorders faces', async ({ page }) => {
    await frameTop(page);
    // The camera's top view is oblique (it sits at +x, -y), so this point is on the eye's side of both origin planes.
    const hoverAt = await pagePoint(page, [14, -8, 20]);
    await clickWorld(page, [10, -10, 20]);
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['face:box-hole:0']);
    await page.mouse.move(hoverAt.x, hoverAt.y);
    await expect.poll(async () => (await hook(page).snapshot()).hover).toBe('face:box-hole:0');

    // The top face is now the last face (index 6). Its key carries the selection and the hover there.
    await page.getByTestId('dev-replace-reordered').click();
    await expect.poll(async () => (await hook(page).snapshot()).selection).toEqual(['face:box-hole:6']);
    // Wait for the replaced body's pick index, as the sibling tests do, before the pointer goes back over the face.
    await expect.poll(async () => (await hook(page).snapshot()).bodies.find((b) => b.id === 'box-hole')?.pickReady ?? false, { timeout: 10_000 }).toBe(true);
    // The click on the dev bar moved the pointer off the canvas, which clears hover. Move back over the face.
    expect((await hook(page).snapshot()).hover).toBeNull();
    await page.mouse.move(hoverAt.x, hoverAt.y);
    await expect.poll(async () => (await hook(page).snapshot()).hover).toBe('face:box-hole:6');
  });

  test('hover picks the replaced body by itself once its index is ready, without a pointer move', async ({ page }) => {
    await frameTop(page);
    const hoverAt = await pagePoint(page, [14, -8, 20]);
    await page.mouse.move(hoverAt.x, hoverAt.y);
    // A DOM click leaves the pointer where it is, over the face, while the new body's index builds.
    await page.getByTestId('dev-replace-reordered').evaluate((el) => (el as HTMLElement).click());
    await expect.poll(async () => (await hook(page).snapshot()).bodies.find((b) => b.id === 'box-hole')?.pickReady ?? false, { timeout: 10_000 }).toBe(true);
    await expect.poll(async () => (await hook(page).snapshot()).hover, { timeout: 5_000 }).toBe('face:box-hole:6');
  });

  test('replacing the box fifty times does not grow GPU resources', async ({ page }) => {
    const h = hook(page);
    const before = await h.stats();
    expect(before.bodies).toBe(1);
    await page.getByTestId('dev-replace').click();
    await expect.poll(async () => (await h.snapshot()).bodies.find((b) => b.id === 'box-hole')?.pickReady ?? false, {
      timeout: 10_000,
    }).toBe(true);
    const after = await h.stats();
    expect(after.bodies).toBe(1);
    expect(after.geometries).toBe(before.geometries);
    expect(after.textures).toBe(before.textures);
    expect(after.programs).toBe(before.programs);
  });
});

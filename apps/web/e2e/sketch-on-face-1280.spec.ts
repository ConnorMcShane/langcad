// P3-07b at 1280 px, with real mouse clicks only. A block is drawn and extruded. Then a circle is sketched on its top face
// (picked in the 3D view) and joined as a boss, which must go outward. A pocket is cut from a side face (Cut goes in
// without Reverse). A curved wall is clicked and gives its reason. The block's height is changed and the boss follows.
// The file is saved, the page is reloaded, and the face sketch still opens from the list and from a pick.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    frame(): { id: string; normal: V3; origin: V3 } | null;
  };
  __sketchStudio: {
    viewport(): { animating: boolean };
    bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
    project(p: V3): Pt;
    pickCanvas(x: number, y: number): { kind: string; bodyId: string; index: number } | null;
    workspace(): { selection: unknown[] };
    modelling(): {
      document: { features: { id: string; name: string; kind: string; plane?: { kind: string } }[] };
      features: Record<string, { state: string; message?: string }>;
    };
  };
}

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p307b/';
const BLOCK_VOLUME = 60 * 40 * 10;
const BOSS = Math.PI * 8 * 8 * 5;
const POCKET = Math.PI * 4 * 4 * 5;
// The circles are drawn with mouse clicks, so their radii are close to 8 and 4 mm, not exact.

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('face-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('face-1280-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
}

/** A real click at a canvas pixel (client coordinates). */
async function click(page: Page, px: Pt): Promise<void> {
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** Client pixel of a world point in the 3D view. */
async function worldPx(page: Page, p: V3): Promise<Pt> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  const c = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.project(q), p);
  return { x: box!.x + c.x, y: box!.y + c.y };
}

/** Client pixel of a point on the open sketch's plane. */
async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await click(page, px);
}

async function volumeOf(page: Page): Promise<number> {
  return page.evaluate(() => {
    const bodies = Object.values((window as unknown as LocalWindow).__sketchStudio.bodies());
    return bodies.length === 1 ? bodies[0]!.volume : -1;
  });
}

async function frameNormal(page: Page): Promise<V3 | null> {
  const f = await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.frame());
  return f ? f.normal : null;
}

function expectNear(actual: number, expected: number, relative = 0.001): void {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(relative);
}

async function extrude(page: Page, options: { distance: string; operation?: 'join' | 'cut' }): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  if (options.operation) await page.getByTestId(`op-${options.operation}`).click();
  await page.getByTestId('field-distance').fill(options.distance);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
}

// The whole path is long (about 40 real-app steps with rebuilds), so it gets more than the default 30 s.
test.setTimeout(120_000);

test('a sketch on a face: block, boss on top, pocket from a side face, curved wall refused, height change, save and reload', async ({ page }) => {
  const errors = await open(page);
  await page.screenshot({ path: SHOTS + 'start.png' });

  // 1. A block: a 60 x 40 rectangle on Top, extruded 10 mm.
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await extrude(page, { distance: '10 mm' });
  await expect.poll(() => volumeOf(page)).toBeGreaterThan(0);
  expectNear(await volumeOf(page), BLOCK_VOLUME);

  // 2. A circle on the top face: Sketch, then a real click on the top of the block.
  await settle(page);
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await settle(page);
  await click(page, await worldPx(page, [-20, 10, 10]));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  const top = await frameNormal(page);
  expect(top).not.toBeNull();
  expect(top![2]).toBeCloseTo(1, 6);
  await settle(page);
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 0 });
  await clickPlane(page, { x: 8, y: 0 });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + 'sketch-on-top.png' });
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // 3. The boss: joined to the block, one way out from the face. The circle is drawn with clicks, so its radius is
  // within about a pixel of 8 mm: the volume is checked to 1 %.
  await extrude(page, { distance: '5 mm', operation: 'join' });
  await expect.poll(() => volumeOf(page)).toBeGreaterThan(BLOCK_VOLUME);
  const afterBoss = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!);
  expectNear(afterBoss.volume, BLOCK_VOLUME + BOSS, 0.01);
  expect(afterBoss.bounds.max[2]).toBeCloseTo(15, 3);
  const bossVolume = afterBoss.volume - BLOCK_VOLUME;

  // 4. A pocket from the right side face (x = 30), at its centre line, 4 mm radius. Cut goes in by default.
  await page.getByTestId('sketch-start').click();
  await settle(page);
  await click(page, await worldPx(page, [30, 0, 5]));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  const side = await frameNormal(page);
  expect(side![0]).toBeCloseTo(1, 6);
  await settle(page);
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 5 });
  await clickPlane(page, { x: 4, y: 5 });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: SHOTS + 'sketch-on-side.png' });
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('op-cut').click();
  await expect(page.getByTestId('field-flip')).toBeChecked();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => volumeOf(page)).toBeLessThan(afterBoss.volume - POCKET * 0.99);
  const afterPocket = await volumeOf(page);
  expectNear(afterBoss.volume - afterPocket, POCKET, 0.01);

  // 5. A curved wall of the boss: the pick is refused and the reason is in the box. No sketch starts.
  await page.getByTestId('sketch-start').click();
  await settle(page);
  // Hovering the curved wall, before any click: the pointer says no, and the face is marked as refused.
  await page.mouse.move((await worldPx(page, [0, -8, 12.5])).x, (await worldPx(page, [0, -8, 12.5])).y);
  await expect(page.getByTestId('viewport-canvas')).toHaveCSS('cursor', 'not-allowed');
  await page.screenshot({ path: SHOTS + 'hover-curved-refused.png' });
  // Hovering a flat face that takes a sketch: the pointer is a pointer, and the face is marked as a choice.
  await page.mouse.move((await worldPx(page, [-20, 10, 10])).x, (await worldPx(page, [-20, 10, 10])).y);
  await expect(page.getByTestId('viewport-canvas')).toHaveCSS('cursor', 'pointer');
  await page.screenshot({ path: SHOTS + 'hover-choice.png' });
  await click(page, await worldPx(page, [0, -8, 12.5]));
  await expect(page.getByTestId('sketch-pick-prompt')).toContainText('curved face');
  await expect(page.getByTestId('sketch-box')).toHaveAttribute('data-phase', 'picking');
  await page.screenshot({ path: SHOTS + 'curved-refused.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // 5b. The other order: the flat top of the block is selected first, then Sketch starts the sketch on that face.
  await settle(page);
  await click(page, await worldPx(page, [-20, 10, 10]));
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.workspace().selection.length)).toBe(1);
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  expect((await frameNormal(page))![2]).toBeCloseTo(1, 6);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // 6. The block's height changes to 25 mm: the boss and the pocket follow their faces.
  const features = await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.modelling().document.features);
  const block = features.find((f) => f.kind === 'extrude')!;
  await page.getByTestId(`edit-${block.id}`).click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('25 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  // The boss keeps its measured size and the pocket its own: only the block changed.
  const expectedMoved = 60 * 40 * 25 + bossVolume - (afterBoss.volume - afterPocket);
  await expect.poll(() => volumeOf(page)).toBeGreaterThan(60 * 40 * 25);
  expectNear(await volumeOf(page), expectedMoved, 0.001);
  const moved = await page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]!);
  expect(moved.bounds.max[2]).toBeCloseTo(30, 3);

  // 7. Save, reload: the solid and the face sketch come back, and a face sketch still opens from the list.
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  const beforeReload = await volumeOf(page);
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expect.poll(() => volumeOf(page), { timeout: 15_000 }).toBeCloseTo(beforeReload, 3);
  // The sketch on the top face (the block's own sketch is on Top, the plane, and is not this one).
  const sketchRow = (await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.modelling().document.features)).find(
    (f) => f.kind === 'sketch' && f.plane?.kind === 'face',
  )!;
  await page.getByTestId(`feature-select-${sketchRow.id}`).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  const reopened = await frameNormal(page);
  expect(reopened![2]).toBeCloseTo(1, 6);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  expect(errors).toEqual([]);
});

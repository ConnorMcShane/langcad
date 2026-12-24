// P3-10 on a face, at 1280 px, with real mouse clicks. A block is drawn and extruded. A pocket is sketched on its right
// side face, its diameter is named "hole" (a parameter), and it is cut into the part. Changing the parameter moves the
// pocket: the solid follows. A second check presses on the drawing while the camera turns to the face, and the point
// lands where the user aimed in the finished view.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): { entities: { kind: string; x?: number; y?: number }[] } | null;
  };
  __sketchStudio: {
    viewport(): { animating: boolean };
    bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
    project(p: V3): Pt;
    turnCamera(dAzimuth: number): void;
  };
}

const BLOCK_VOLUME = 60 * 40 * 10;
const pocketVolume = (diameter: number) => Math.PI * (diameter / 2) ** 2 * 5;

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
    if (!window.sessionStorage.getItem('face-named-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('face-named-1280-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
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

/** A real click on a point of the open sketch's plane. */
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

function expectNear(actual: number, expected: number, relative = 0.001): void {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(relative);
}

async function addParameter(page: Page, name: string, expr: string): Promise<void> {
  if (!(await page.getByTestId('param-new-name').isVisible())) await page.getByRole('button', { name: 'Add a parameter' }).click();
  await page.getByTestId('param-new-name').fill(name);
  await page.getByTestId('param-new-expr').fill(expr);
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId(`param-row-${name}`)).toBeVisible();
}

async function extrude(page: Page, options: { distance: string; operation?: 'join' | 'cut' }): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  if (options.operation) await page.getByTestId(`op-${options.operation}`).click();
  await page.getByTestId('field-distance').fill(options.distance);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
}

/** A 60 x 40 block: a rectangle on Top, extruded 10 mm. */
async function drawBlock(page: Page): Promise<void> {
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
  await extrude(page, { distance: '10 mm' });
  await expect.poll(() => volumeOf(page)).toBeGreaterThan(0);
  expectNear(await volumeOf(page), BLOCK_VOLUME);
}

/** Starts a sketch on the block's right side face (x = 30), by a real click on the face, and waits for the turn. */
async function sketchOnSideFace(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await settleCamera(page);
  await click(page, await worldPx(page, [30, 0, 5]));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  await settleCamera(page);
}

test.setTimeout(180_000);

test('a pocket on a side face sized by the parameter "hole": cut into the part, then the parameter changes and the pocket follows', async ({ page }) => {
  const errors = await open(page);
  await addParameter(page, 'hole', '8 mm');
  await drawBlock(page);

  // The pocket: a circle on the side face, centre (0, 5), 4 mm radius drawn by clicks; its diameter is named "hole".
  await sketchOnSideFace(page);
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 5 });
  await clickPlane(page, { x: 4, y: 5 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: 9 });
  await clickPlane(page, { x: 0, y: 15 });
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
  await page.keyboard.type('hole');
  await page.keyboard.press('Enter');
  // The named size reads the parameter: the label is named from hole and reads 8 mm.
  await expect(page.getByRole('button', { name: 'Diameter 8 mm, from hole' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'test-results/sketch-face-named-1280/pocket-named.png' });
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // Cut goes in by default: the 8 mm pocket takes pi r^2 depth out of the block.
  await extrude(page, { distance: '5 mm', operation: 'cut' });
  await expect.poll(() => volumeOf(page)).toBeLessThan(BLOCK_VOLUME - pocketVolume(8) * 0.99);
  expectNear(BLOCK_VOLUME - (await volumeOf(page)), pocketVolume(8), 0.01);
  await page.screenshot({ path: 'test-results/sketch-face-named-1280/pocket-cut.png' });

  // The parameter changes to 6 mm: the pocket follows, and the solid gains back the difference.
  const before = await volumeOf(page);
  const field = page.getByTestId('param-expr-hole');
  await field.fill('6 mm');
  await field.press('Enter');
  await expect.poll(() => volumeOf(page)).toBeGreaterThan(before + 50);
  expectNear(BLOCK_VOLUME - (await volumeOf(page)), pocketVolume(6), 0.01);
  await page.screenshot({ path: 'test-results/sketch-face-named-1280/pocket-follows.png' });

  expect(errors).toEqual([]);
});

test('a press on the drawing while the camera turns to a face lands where the user aimed in the finished view', async ({ page }) => {
  const errors = await open(page);
  await drawBlock(page);

  // The face view is settled: the aim is the pixel of the drawing point (10, 5) as the finished view shows it.
  await sketchOnSideFace(page);
  const aim = await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.planeToPixel({ x: 10, y: 5 }));
  expect(aim).not.toBeNull();
  const a = aim!;

  // Turn away, settle, then turn back and press in the same task: the press is made mid-turn, to the finished view.
  await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.turnCamera(0.5));
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
  await settleCamera(page);
  await page.keyboard.press('r');
  await page.evaluate(({ x, y }) => {
    const w = window as unknown as LocalWindow;
    w.__sketchStudio.turnCamera(-0.5);
    const canvas = document.querySelector('[data-testid="viewport-canvas"]') as HTMLElement;
    // A synthetic pointer is not an active one, so the browser refuses to capture it; the capture calls are no-ops here.
    canvas.setPointerCapture = () => undefined;
    canvas.releasePointerCapture = () => undefined;
    const init = { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...init, buttons: 0 }));
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...init, button: 0, buttons: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...init, button: 0, buttons: 0 }));
    delete (canvas as Partial<HTMLElement>).setPointerCapture;
    delete (canvas as Partial<HTMLElement>).releasePointerCapture;
  }, a);
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
  await settleCamera(page);

  // The second corner is pressed with the mouse in the finished view.
  const b = await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.planeToPixel({ x: 20, y: 8 }));
  await click(page, b!);
  await page.keyboard.press('Escape');

  // The first corner must sit at (10, 5) in the sketch plane: a press placed in the view current at the press would be
  // off by the whole turn.
  const corners = await page.evaluate(() => {
    const pts = ((window as unknown as LocalWindow).__sketchMode.snapshot()?.entities ?? []).filter(
      (e) => e.kind === 'point' && e.x !== undefined && e.y !== undefined,
    );
    return pts.map((e) => ({ x: e.x!, y: e.y! }));
  });
  const nearest = Math.min(...corners.map((p) => Math.hypot(p.x - 10, p.y - 5)));
  expect(nearest).toBeLessThan(0.5);
  await page.screenshot({ path: 'test-results/sketch-face-named-1280/turn-press.png' });

  expect(errors).toEqual([]);
});

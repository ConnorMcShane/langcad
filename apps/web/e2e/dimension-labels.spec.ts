// P3-03b in the real app at 1280 px, with real mouse presses only. A 100 x 60 plate and a circle 10 mm from its left edge.
// The size's label is dragged with the mouse: the circle and the plate do not move, the label stays where it was dropped
// through Finish, reopen, save and reload, and the drag is stored as an offset on the size (not on the drawing).

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test-results/dimension-labels';
type Pt = { x: number; y: number };

interface SketchModeHook {
  snapshot(): {
    entities: { id: string; kind: string; start?: string; end?: string; x?: number; y?: number }[];
    constraints: { id: string; labelOffset?: { dx: number; dy: number }; constraint: { kind: string; value?: { expr: string } } }[];
  } | null;
  planeToPixel(p: Pt): Pt | null;
}
interface StudioHook {
  viewport(): { animating: boolean };
  modelling(): { document: { features: { kind: string; constraints?: { id: string; labelOffset?: { dx: number; dy: number } }[] }[] } };
}
type HookWindow = { __sketchMode: SketchModeHook; __sketchStudio: StudioHook };

test.use({ viewport: { width: 1280, height: 800 } });

const status = (page: Page) => page.getByTestId('save-status');

async function open(page: Page, key: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript((k: string) => {
    if (!window.sessionStorage.getItem(k)) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem(k, '1');
    }
  }, key);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  mkdirSync(SHOTS, { recursive: true });
  return errors;
}

/** Waits until the viewport has no camera turn running; a press during a turn lands where the view was a moment before. */
async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchStudio.viewport().animating)).toBe(false);
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as HookWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function startTopSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settle(page);
}

async function live(page: Page) {
  return page.evaluate(() => {
    const s = (window as unknown as HookWindow).__sketchMode.snapshot();
    return s ? { entities: s.entities, constraints: s.constraints } : null;
  });
}

/** The stored label offsets of the document's sketch features (the saved file's view). */
async function storedOffsets(page: Page): Promise<Record<string, { dx: number; dy: number } | undefined>> {
  return page.evaluate(() => {
    const out: Record<string, { dx: number; dy: number } | undefined> = {};
    for (const f of (window as unknown as HookWindow).__sketchStudio.modelling().document.features) {
      if (f.kind !== 'sketch') continue;
      for (const c of f.constraints ?? []) out[c.id] = c.labelOffset;
    }
    return out;
  });
}

/** The centre of a label, measured from the canvas's top-left corner, so a view that is shifted does not change it. */
async function labelCentre(page: Page, id: string): Promise<Pt> {
  const label = page.locator(`.sk-dim[data-constraint="${id}"]`);
  const box = await label.boundingBox();
  const canvas = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box || !canvas) throw new Error('no label box');
  return { x: box.x + box.width / 2 - canvas.x, y: box.y + box.height / 2 - canvas.y };
}

test('a dragged size label stays where it was put: Finish, reopen, save and reload keep the place, and the drawing does not move', async ({ page }) => {
  const errors = await open(page, 'p3-03b-labels-init');
  await startTopSketch(page);

  // The plate: 100 x 60, from (-50, -30) to (50, 30).
  await page.keyboard.press('r');
  await clickPlane(page, { x: -50, y: -30 });
  await clickPlane(page, { x: 50, y: 30 });
  await page.keyboard.press('Escape');

  // The circle centred at (-40, -15), and its size: the distance from the centre to the left edge, 10 mm.
  await page.keyboard.press('c');
  await clickPlane(page, { x: -40, y: -15 });
  await clickPlane(page, { x: -35, y: -15 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: -40, y: -10 });
  await clickPlane(page, { x: -50, y: 0 });
  await clickPlane(page, { x: -64, y: -15 });
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('10');
  await page.keyboard.type('10');
  await page.keyboard.press('Enter');
  const sizeId = (await live(page))!.constraints.find((c) => c.constraint.kind === 'distanceToLine')!.id;
  const label = page.locator(`.sk-dim[data-constraint="${sizeId}"]`);
  await expect(label).toBeVisible();
  const entitiesBefore = (await live(page))!.entities.length;

  // Drag the label with the mouse, 60 px right and 40 px down, in steps.
  await settle(page);
  const start = await label.boundingBox();
  const cx = start!.x + start!.width / 2;
  const cy = start!.y + start!.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 60, cy + 40, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await live(page))?.constraints.find((c) => c.id === sizeId)?.labelOffset).toBeDefined();
  const dragged = await labelCentre(page, sizeId);
  const moved = await label.boundingBox();
  expect(Math.abs(moved!.x + moved!.width / 2 - (cx + 60))).toBeLessThan(3);
  expect(Math.abs(moved!.y + moved!.height / 2 - (cy + 40))).toBeLessThan(3);
  // The press on the label did not draw anything, and the size is still 10 mm.
  expect((await live(page))!.entities.length).toBe(entitiesBefore);
  expect((await live(page))!.constraints.find((c) => c.id === sizeId)!.constraint.value?.expr).toBe('10 mm');
  const offset = (await live(page))!.constraints.find((c) => c.id === sizeId)!.labelOffset!;
  expect(offset.dx).not.toBe(0);
  await page.screenshot({ path: `${SHOTS}/label-dragged.png` });

  // Finish, then reopen from the row: the label is where it was put.
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  const row = page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' });
  await row.dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  expect(Math.abs((await labelCentre(page, sizeId)).x - dragged.x)).toBeLessThan(3);
  expect(Math.abs((await labelCentre(page, sizeId)).y - dragged.y)).toBeLessThan(3);
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // Save, reload: the offset is in the saved document, and the reopened label is still there.
  await page.keyboard.press('Control+s');
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  expect((await storedOffsets(page))[sizeId]).toEqual(offset);
  await page.reload();
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  expect((await storedOffsets(page))[sizeId]).toEqual(offset);
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await expect(page.locator(`.sk-dim[data-constraint="${sizeId}"]`)).toBeVisible();
  expect(Math.abs((await labelCentre(page, sizeId)).x - dragged.x)).toBeLessThan(3);
  expect(Math.abs((await labelCentre(page, sizeId)).y - dragged.y)).toBeLessThan(3);
  await page.screenshot({ path: `${SHOTS}/label-after-reload.png` });
  expect(errors).toEqual([]);
});

test('P3-03b: a parameter changed while the sketch is open shows in its size labels at once (diameter, and a formula)', async ({ page }) => {
  const errors = await open(page, 'p3-03b-live-init');
  // The parameter pin = 9 mm, in the left panel, before the sketch opens.
  if (!(await page.getByTestId('param-new-name').isVisible())) await page.getByRole('button', { name: 'Add a parameter' }).click();
  await page.getByTestId('param-new-name').fill('pin');
  await page.getByTestId('param-new-expr').fill('9 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-row-pin')).toBeVisible();

  await startTopSketch(page);
  // A circle centred at (0, 0), its edge at (8, 0): its diameter is driven by pin.
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 0 });
  await clickPlane(page, { x: 8, y: 0 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: 8, y: 0 });
  await clickPlane(page, { x: 14, y: 12 });
  await page.keyboard.type('pin');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-testid="sketch-dimension"]', { hasText: 'fx ⌀9' })).toHaveCount(1);

  // A line from (-30, -25) to (30, -25), its length driven by the formula pin / 2: 4.5 mm.
  await page.keyboard.press('l');
  await clickPlane(page, { x: -30, y: -25 });
  await clickPlane(page, { x: 30, y: -25 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: -25 });
  await clickPlane(page, { x: 0, y: -35 });
  await page.keyboard.type('pin / 2');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-testid="sketch-dimension"]', { hasText: 'fx 4.5' })).toHaveCount(1);
  await settle(page);

  // Change pin to 4 mm in the left panel while the sketch is open. The circle shrinks; the labels must follow at once.
  await page.getByTestId('param-expr-pin').fill('4 mm');
  await page.getByTestId('param-expr-pin').press('Enter');
  await expect(page.locator('[data-testid="sketch-dimension"]', { hasText: 'fx ⌀4' })).toHaveCount(1, { timeout: 1000 });
  await expect(page.locator('[data-testid="sketch-dimension"]', { hasText: 'fx 2' })).toHaveCount(1, { timeout: 1000 });
  await expect(page.locator('[data-testid="sketch-dimension"]', { hasText: 'fx ⌀9' })).toHaveCount(0);
  expect(errors).toEqual([]);
});


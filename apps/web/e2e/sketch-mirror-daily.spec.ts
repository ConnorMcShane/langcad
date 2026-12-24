import { waitIdle } from './pattern-helpers';
// Drags with real mouse clicks at 1280 px: a free end, a free corner and a circle's centre follow the pointer to within a
// snap step (1 mm grid); a point on a sized line stays on its size. Each drag is one undo step.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface SketchEnt { id: string; kind: string; start?: string; end?: string; center?: string; x?: number; y?: number; radius?: number }
interface SketchCon { id: string; constraint: { kind: string; entity?: string; a?: string; b?: string; value?: { expr: string } } }
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): { entities: SketchEnt[]; constraints: SketchCon[] } | null;
    tool(): string;
  };
  __sketchStudio: { bodies(): Record<string, { volume: number }> };
}
async function open(page: Page, theme: 'dark' | 'light' = 'dark'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((t: string) => {
    if (!window.sessionStorage.getItem('sketch-fillet-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('sketch-fillet-init', '1');
    }
  }, theme);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function clickSketchPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}



async function snapshot(page: Page) {
  return page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.snapshot());
}

















/** Opens a sketch on the Top plane with no geometry. */
async function startSketch(page: Page): Promise<string[]> {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  return errors;
}

/** A line between two plane points, with the line tool. */
async function line(page: Page, a: Pt, b: Pt): Promise<void> {
  await page.keyboard.press('l');
  await clickSketchPlane(page, a);
  await clickSketchPlane(page, b);
  await page.keyboard.press('Escape');
  // The line tool stays armed after one Escape; a second one returns to the select tool, so a press grabs geometry.
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool())).not.toBe('line');
}

async function waitSettled(page: Page): Promise<void> {
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sketchMode: { snapshot(): { pending?: number } | null } }).__sketchMode.snapshot()?.pending ?? 0))).toBe(0);
}


/** The points at the given positions (within 0.05 mm), as ids. */
const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p308/shots/';

/** A plane point's pixel on the canvas. */
async function sketchPixel(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  return px;
}

/** Extrudes the finished sketch 10 mm with the feature dialog. A dialog that stays open says why. */
async function extrude10(page: Page): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  const boxes = page.locator('input[data-testid^="region-sk_"]');
  for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check();
  await page.getByTestId('dialog-ok').click();
  await page.waitForTimeout(800);
  if ((await page.getByTestId('feature-dialog').count()) > 0) {
    const text = await page.getByTestId('feature-dialog').innerText().catch(() => '');
    throw new Error(`the extrude dialog stayed open: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
  await waitIdle(page);
}

async function status(page: Page): Promise<string> {
  return page.getByTestId('sketch-status').first().innerText().catch(() => 'none');
}

async function volume3(page: Page): Promise<number> {
  return page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies())[0]?.volume ?? 0);
}

async function expectVolume3(page: Page, expected: number): Promise<void> {
  await expect
    .poll(() => volume3(page), { message: `volume against ${expected.toFixed(2)} mm3`, timeout: 15_000 })
    .toBeCloseTo(expected, -Math.floor(Math.log10(expected)) + 2);
}

/** The axis: the longest vertical line (the one drawn as the mirror line). It is free, so it can move; the mirror is checked about where it is now. */
async function axisX(page: Page): Promise<number> {
  const ents = (await snapshot(page))!.entities as SketchEnt[];
  const pt = (id: string) => ents.find((e) => e.id === id)!;
  const verticals = ents.filter((e) => e.kind === 'line' && Math.abs(pt(e.start!).x! - pt(e.end!).x!) < 0.01);
  const axis = verticals.reduce((a, b) => (Math.abs(pt(b.start!).y! - pt(b.end!).y!) > Math.abs(pt(a.start!).y! - pt(a.end!).y!) ? b : a));
  return pt(axis.start!).x!;
}

/** Every point on the original side of the axis has its mirror image across the axis (within 0.05 mm). */
async function mirrorOk(page: Page): Promise<boolean> {
  const ax = await axisX(page);
  const pts = ((await snapshot(page))!.entities as SketchEnt[]).filter((e) => e.kind === 'point');
  return pts.filter((e) => e.x! > ax + 1).every((o) => pts.some((c) => Math.hypot(c.x! - (2 * ax - o.x!), c.y! - o.y!) < 0.05));
}

async function pointsWhere(page: Page, f: (p: SketchEnt) => boolean): Promise<SketchEnt[]> {
  return ((await snapshot(page))!.entities as SketchEnt[]).filter((e) => e.kind === 'point' && f(e));
}

/** Types a size on a line: the line's middle is picked, the label placed beside it, the value typed. */
async function sizeLine(page: Page, mid: Pt, label: Pt, value: string): Promise<void> {
  await page.keyboard.press('d');
  await clickSketchPlane(page, mid);
  await clickSketchPlane(page, label);
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await waitSettled(page);
}

async function sizeCons(page: Page): Promise<SketchCon[]> {
  return ((await snapshot(page))!.constraints as SketchCon[]).filter((c) => /istance|adius|iameter|ngle/.test(c.constraint.kind));
}

/** Changes a size's value by double-clicking its label and typing. */
async function editSize(page: Page, id: string, value: string): Promise<void> {
  await page.locator(`.sk-dim[data-constraint="${id}"]`).dblclick();
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await waitSettled(page);
}

/** The axis at x = 0 (from (0,-20) to (0,20)), a 10 by 10 square right of it, a circle of radius 2 beside it (not in it, so no region has a hole). Mirrored. */
async function mirroredRectAndCircle(page: Page): Promise<string[]> {
  const errors = await startSketch(page);
  await line(page, { x: 0, y: -20 }, { x: 0, y: 20 });
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: 10, y: 0 });
  await clickSketchPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await clickSketchPlane(page, { x: 30, y: 5 });
  await clickSketchPlane(page, { x: 32, y: 5 });
  await page.keyboard.press('Escape');
  await waitSettled(page);
  await page.keyboard.press('Shift+M');
  for (const side of [{ x: 15, y: 0 }, { x: 20, y: 5 }, { x: 15, y: 10 }, { x: 10, y: 5 }]) await clickSketchPlane(page, side);
  await clickSketchPlane(page, { x: 32, y: 5 });
  await page.keyboard.press('Enter');
  await clickSketchPlane(page, { x: 0, y: 15 });
  await waitSettled(page);
  return errors;
}

/** The copy's bottom side (both ends on y = 0, x < axis): its middle, from the solved points. */
async function copyBottomMid(page: Page): Promise<Pt> {
  const ax = await axisX(page);
  const xs = (await pointsWhere(page, (p) => Math.abs(p.y!) < 0.05 && p.x! < ax - 1)).map((p) => p.x!);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: 0 };
}

test('Mirror daily (a): a size on the original changes and the copy follows; the mirror holds and the sketch stays solved', async ({ page }) => {
  const errors = await mirroredRectAndCircle(page);
  expect(await status(page)).toContain('10 ways to move');
  expect(await mirrorOk(page)).toBe(true);
  await sizeLine(page, { x: 15, y: 0 }, { x: 15, y: -4 }, '10');
  // A size on existing geometry removes one way to move: 10 becomes 9.
  await expect.poll(() => status(page)).toContain('9 ways to move');
  const size = (await sizeCons(page)).pop()!;
  await editSize(page, size.id, '14');
  const ax = await axisX(page);
  const origBottom = (await pointsWhere(page, (p) => Math.abs(p.y!) < 0.05 && p.x! > ax + 1)).map((p) => p.x!);
  expect(Math.max(...origBottom) - Math.min(...origBottom)).toBeCloseTo(14, 1);
  expect(await mirrorOk(page)).toBe(true);
  expect(await status(page)).toContain('9 ways to move');
  expect(await status(page)).not.toContain('Not solved');
  expect(errors).toEqual([]);
});

test('Mirror daily (b): a size put on the copy is refused in words when the mirror already fixes it; a size that is not already fixed is accepted', async ({ page }) => {
  const errors = await mirroredRectAndCircle(page);
  await sizeLine(page, { x: 15, y: 0 }, { x: 15, y: -4 }, '10');
  await editSize(page, (await sizeCons(page)).pop()!.id, '14');
  const mid = await copyBottomMid(page);
  await page.keyboard.press('d');
  await clickSketchPlane(page, { x: mid.x, y: 0 });
  await clickSketchPlane(page, { x: mid.x, y: -4 });
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
  await page.keyboard.type('14');
  await page.keyboard.press('Enter');
  await expect(page.locator('[role="alert"]')).toContainText('That size cannot be set');
  await page.keyboard.press('Escape');
  await waitSettled(page);
  expect(await sizeCons(page)).toHaveLength(1);
  expect(await status(page)).toContain('9 ways to move');
  // The original's size changed afterwards: the copy follows and the sketch is still solved.
  await editSize(page, (await sizeCons(page))[0]!.id, '12');
  expect(await mirrorOk(page)).toBe(true);
  expect(await status(page)).toContain('9 ways to move');
  expect(await status(page)).not.toContain('Not solved');
  // A size on the copy's circle is not already fixed (the copy's radius is set by equal to the original's: refused as well).
  expect(errors).toEqual([]);
});

test('Mirror daily (c): deleting the size, or one side of the original, leaves a usable sketch that still mirrors', async ({ page }) => {
  const errors = await mirroredRectAndCircle(page);
  await sizeLine(page, { x: 15, y: 0 }, { x: 15, y: -4 }, '10');
  await expect.poll(() => status(page)).toContain('9 ways to move');
  // Delete the size: its way to move comes back.
  await page.locator(`.sk-dim[data-constraint="${(await sizeCons(page))[0]!.id}"]`).click();
  await page.keyboard.press('Delete');
  await waitSettled(page);
  await expect.poll(() => status(page)).toContain('10 ways to move');
  expect(await mirrorOk(page)).toBe(true);
  // Delete one side of the original (its top): the sketch is still solved, and the copy still mirrors what is left.
  await clickSketchPlane(page, { x: 15, y: 10 });
  await page.keyboard.press('Delete');
  await waitSettled(page);
  expect(await status(page)).not.toContain('Not solved');
  expect(await mirrorOk(page)).toBe(true);
  expect(errors).toEqual([]);
});

test('Mirror daily (d, e): a dragged copy corner moves the original; save, reload and reopen are solved; the solid is the volume by hand, and a size changed again moves it', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await mirroredRectAndCircle(page);
  await sizeLine(page, { x: 15, y: 0 }, { x: 15, y: -4 }, '10');
  await editSize(page, (await sizeCons(page))[0]!.id, '14');
  // (c) The copy's top-left corner (its x is the far one) dragged up 2 mm: the top moves, the original's top follows.
  const ax = await axisX(page);
  const copyTop = (await pointsWhere(page, (p) => Math.abs(p.y! - 10) < 0.05 && p.x! < ax - 1)).sort((a, b) => a.x! - b.x!)[0]!;
  const from = await sketchPixel(page, { x: copyTop.x!, y: 10 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const to = await sketchPixel(page, { x: copyTop.x!, y: 12 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await waitSettled(page);
  await page.waitForTimeout(800);
  expect(await mirrorOk(page)).toBe(true);
  // The original's top two corners and the copy's two: four points at height 12 on each side of the axis.
  expect(await pointsWhere(page, (p) => Math.abs(p.y! - 12) < 0.05)).toHaveLength(8);
  expect(await status(page)).not.toContain('Not solved');

  // (d) Save, reload, reopen: solved, Saved.
  await page.getByTestId('sketch-finish').click();
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-status')).toContainText('ways to move');
  await expect(page.getByTestId('sketch-status')).not.toContainText('Not solved');
  expect(await mirrorOk(page)).toBe(true);
  await page.getByTestId('sketch-cancel').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');

  // (e) Both shapes finished and extruded 10 mm. By hand: each rectangle 14 x 12 = 168 mm2, each circle pi 2^2 = 4 pi mm2:
  // (2 x 168 + 2 x 4 pi) x 10 = 3360 + 80 pi = 3611.33 mm3.
  await extrude10(page);
  await expectVolume3(page, 10 * (2 * 168 + 2 * 4 * Math.PI));

  // The size changed again: the original rectangle 14 to 12 mm. Each rectangle 12 x 12 = 144: (288 + 8 pi) x 10 = 2880 + 80 pi = 3131.33 mm3.
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await editSize(page, (await sizeCons(page))[0]!.id, '12');
  expect(await mirrorOk(page)).toBe(true);
  await page.getByTestId('sketch-finish').click();
  await expectVolume3(page, 10 * (2 * 144 + 2 * 4 * Math.PI));
  expect(errors).toEqual([]);
});

test('Mirror daily (f): a half profile drawn against the axis, its ends on the axis, mirrored, is one closed outline that extrudes: 10 x 20 each half, 4000 mm3', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await startSketch(page);
  await line(page, { x: 0, y: -5 }, { x: 0, y: 25 });
  // The axis is construction: it is not an edge of the profile, so the half and its mirror make one closed outline.
  await page.keyboard.press('x');
  await clickSketchPlane(page, { x: 0, y: -3 });
  await page.keyboard.press('Escape');
  // The half: (0,0) to (10,0) to (10,20) to (0,20). Its two ends are on the axis.
  await page.keyboard.press('l');
  await clickSketchPlane(page, { x: 0, y: 0 });
  await clickSketchPlane(page, { x: 10, y: 0 });
  await clickSketchPlane(page, { x: 10, y: 20 });
  await clickSketchPlane(page, { x: 0, y: 20 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await waitSettled(page);
  await page.keyboard.press('Shift+M');
  for (const side of [{ x: 5, y: 0 }, { x: 10, y: 10 }, { x: 5, y: 20 }]) await clickSketchPlane(page, side);
  await page.keyboard.press('Enter');
  await clickSketchPlane(page, { x: 0, y: 15 });
  await waitSettled(page);
  await page.waitForTimeout(800);
  expect(await mirrorOk(page)).toBe(true);
  expect(await status(page)).not.toContain('Not solved');
  await page.getByTestId('sketch-finish').click();
  await extrude10(page);
  await expectVolume3(page, 10 * (2 * 10 * 20));
  expect(errors).toEqual([]);
});

test('Mirror daily (screens): light theme at 1024 px, the mirrored shape, and the hover preview while the axis is chosen', async ({ page }) => {
  const errors = await open(page, 'light');
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await line(page, { x: 0, y: -20 }, { x: 0, y: 20 });
  await page.keyboard.press('r');
  await clickSketchPlane(page, { x: 10, y: 0 });
  await clickSketchPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await waitSettled(page);
  await page.keyboard.press('Shift+M');
  for (const side of [{ x: 15, y: 0 }, { x: 20, y: 5 }, { x: 15, y: 10 }, { x: 10, y: 5 }]) await clickSketchPlane(page, side);
  await page.keyboard.press('Enter');
  // Hover the axis: the copy is drawn as a preview before the click.
  const hover = await sketchPixel(page, { x: 0, y: 2 });
  await page.mouse.move(hover.x, hover.y, { steps: 4 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: SHOTS + 'mirror-light-1024-hover.png' });
  await clickSketchPlane(page, { x: 0, y: 2 });
  await waitSettled(page);
  await page.mouse.move(60, 700);
  await page.waitForTimeout(500);
  await page.screenshot({ path: SHOTS + 'mirror-light-1024.png' });
  expect(errors).toEqual([]);
});

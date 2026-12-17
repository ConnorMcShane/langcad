// The linear pattern tool (Shift+P) with real mouse clicks and typed values at 1280 px (P3-04f). A plate 80 by 70 mm; two
// holes of diameter 6 mm, one at the start of a row of five (pitch 12 mm) and one at the start of a 3 by 2 grid (20 mm by
// 15 mm). Each pattern is one undo step. Volumes are worked out by hand in the comments.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickPlane, open, waitIdle } from './pattern-helpers';

type Pt = { x: number; y: number };
interface SketchEnt { id: string; kind: string; start?: string; end?: string; center?: string; x?: number; y?: number; radius?: number }
interface SketchCon { id: string; constraint: { kind: string; a?: string; b?: string; entity?: string; value?: { expr: string } } }
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): { entities: SketchEnt[]; constraints: SketchCon[]; pending?: number } | null;
    tool(): string;
  };
}

const SHOT = (name: string) => '/private/tmp/claude-501/s/468759476169/scratchpad/p304f/' + name;

async function snapshot(page: Page) {
  return page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.snapshot());
}

async function toolName(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.tool());
}

async function waitSettled(page: Page): Promise<void> {
  await expect.poll(async () => (await snapshot(page))?.pending ?? 0).toBe(0);
}

async function status(page: Page): Promise<string> {
  return page.getByTestId('sketch-status').first().innerText().catch(() => 'none');
}

/** Opens a sketch on the Top plane, with no geometry. */
async function startSketch(page: Page): Promise<string[]> {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  return errors;
}

/** A rectangle by two corners, with the rectangle tool. */
async function rect(page: Page, a: Pt, b: Pt): Promise<void> {
  await page.keyboard.press('r');
  await clickPlane(page, a);
  await clickPlane(page, b);
  await page.keyboard.press('Escape');
  await waitSettled(page);
}

/** A circle by its centre and a point on its edge, with the circle tool. */
async function circle(page: Page, centre: Pt, edge: Pt): Promise<void> {
  await page.keyboard.press('c');
  await clickPlane(page, centre);
  await clickPlane(page, edge);
  // One Escape leaves the circle tool; a second would leave the sketch when nothing is picked.
  await page.keyboard.press('Escape');
  await waitSettled(page);
}

/** A circle's diameter: the dimension tool, the circle picked on its edge, the label placed, the value typed. */
async function diameter(page: Page, edge: Pt, label: Pt, value: string): Promise<void> {
  await page.keyboard.press('d');
  await clickPlane(page, edge);
  await clickPlane(page, label);
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await waitSettled(page);
}

/** Changes a size by double-clicking its label and typing a new value (the same as the Dimension edit). */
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

/**
 * A linear pattern with real clicks: the circle picked on its edge, Enter, the direction key, then the typed count and
 * spacing (Tab between fields). The tool closes after Enter.
 */
async function pattern(page: Page, pick: Pt, dir: 'h' | 'v', count: string, spacing: string, more?: { count2: string; spacing2: string }): Promise<void> {
  await page.keyboard.press('Shift+P');
  await expect.poll(() => toolName(page)).toBe('patternLinear');
  await clickPlane(page, pick);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('sketch-box-hint')).toContainText('Click a line for the direction');
  await page.keyboard.press(dir);
  await page.keyboard.type(count);
  await page.keyboard.press('Tab');
  await page.keyboard.type(spacing);
  if (more) {
    await page.keyboard.press('Tab');
    await page.keyboard.type(more.count2);
    await page.keyboard.press('Tab');
    await page.keyboard.type(more.spacing2);
  }
  await page.keyboard.press('Enter');
  await expect.poll(() => toolName(page)).not.toBe('patternLinear');
  await waitSettled(page);
}

/** True when a centre list holds the point within 0.01 mm (the solver's answer is not exact to the last digit). */
function hasCentre(list: Pt[], p: Pt): boolean {
  return list.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.01);
}

/** The centres of every circle, as the solved sketch has them, sorted by x then y. */
async function circleCentres(page: Page): Promise<Pt[]> {
  const ents = (await snapshot(page))!.entities;
  const pts = (id: string) => ents.find((e) => e.id === id && e.kind === 'point');
  return ents
    .filter((e) => e.kind === 'circle')
    .map((c) => ({ x: pts(c.center!)!.x!, y: pts(c.center!)!.y! }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
}

async function circleRadii(page: Page): Promise<number[]> {
  return ((await snapshot(page))!.entities as SketchEnt[]).filter((e) => e.kind === 'circle').map((e) => e.radius!);
}

/** The plate and both holes: the row at y = -20, the grid starting at (-30, 5). Diameter 6 mm on each original. */
async function drawHoles(page: Page): Promise<void> {
  await rect(page, { x: -40, y: -35 }, { x: 40, y: 35 });
  await circle(page, { x: -30, y: -20 }, { x: -27, y: -20 });
  await diameter(page, { x: -30, y: -17 }, { x: -20, y: -30 }, '6');
  await circle(page, { x: -30, y: 5 }, { x: -27, y: 5 });
  await diameter(page, { x: -30, y: 8 }, { x: -20, y: 22 }, '6');
}

test('Linear pattern at 1280 px: a row of five holes and a 3 by 2 grid in a plate, solved, extruded to the volume by hand; the diameter and the spacing edited afterwards', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await startSketch(page);
  await drawHoles(page);
  await waitSettled(page);
  expect(await status(page)).not.toContain('Not solved');

  // Row: the original at (-30, -20), four copies at 12 mm pitch along x. Count 5 counts the original.
  await pattern(page, { x: -30, y: -23 }, 'h', '5', '12');
  await expect.poll(async () => (await circleCentres(page)).length).toBe(6);
  expect(hasCentre(await circleCentres(page), { x: -6, y: -20 })).toBe(true);
  expect(hasCentre(await circleCentres(page), { x: 18, y: -20 })).toBe(true);

  // Grid: the original at (-30, 5), 3 across at 20 mm and 2 up at 15 mm, perpendicular to the first direction.
  await pattern(page, { x: -30, y: 2 }, 'h', '3', '20', { count2: '2', spacing2: '15' });
  await expect.poll(async () => (await circleCentres(page)).length).toBe(11);
  for (const p of [{ x: -10, y: 5 }, { x: 10, y: 5 }, { x: -30, y: 20 }, { x: 10, y: 20 }]) {
    expect(hasCentre(await circleCentres(page), p)).toBe(true);
  }
  await waitSettled(page);
  await expect.poll(() => status(page)).toContain('ways to move');
  expect(await status(page)).not.toContain('Not solved');
  await page.screenshot({ path: SHOT('pattern-dark-1280.png') });

  // Extruded 10 mm, the plate with eleven holes of diameter 6 (radius 3). By hand: 80 x 70 x 10 = 56000 mm3, less
  // 11 x pi x 3^2 x 10 = 3110.18 mm3: 52889.82 mm3.
  await page.getByTestId('sketch-finish').click();
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  // The outer boundary with its holes left open is the profile. Each hole's own disc is a region too, and it must stay
  // unticked: ticking it would fill the hole back in.
  const boxes = page.locator('input[data-testid^="region-sk_"]');
  let outer = 0;
  for (let i = 0; i < (await boxes.count()); i++) {
    const row = await boxes.nth(i).evaluate((el) => (el.closest('label') ?? el.parentElement)?.textContent ?? '');
    if (row.includes('outer boundary')) {
      await boxes.nth(i).check();
      outer++;
    }
  }
  expect(outer).toBe(1);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expect.poll(async () => Math.abs(((await bodyVolumes(page))[0] ?? 0) - (56000 - 11 * Math.PI * 9 * 10)) / 52889.82).toBeLessThan(0.001);

  // Edit: the row's original diameter 6 to 8 (radius 4), and the row's spacing 12 to 14. The copies follow both. By hand the
  // row's five holes have radius 4 and the grid's six keep radius 3: 56000 - (5 x pi x 4^2 x 10 + 6 x pi x 3^2 x 10) =
  // 56000 - 1340 pi = 51790.27 mm3.
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  const sizes = ((await snapshot(page))!.constraints as SketchCon[]).filter((c) => c.constraint.kind === 'diameter');
  await editSize(page, sizes[0]!.id, '8');
  const distances = ((await snapshot(page))!.constraints as SketchCon[]).filter((c) => c.constraint.kind === 'distance');
  await editSize(page, distances.find((c) => c.constraint.value?.expr === '12 mm')!.id, '14');
  await waitSettled(page);
  expect(await status(page)).not.toContain('Not solved');
  expect(await circleRadii(page)).toEqual(expect.arrayContaining([4, 4, 4, 4, 4]));
  expect(hasCentre(await circleCentres(page), { x: 26, y: -20 })).toBe(true);
  await page.getByTestId('sketch-finish').click();
  await expect.poll(async () => Math.abs(((await bodyVolumes(page))[0] ?? 0) - (56000 - 1340 * Math.PI)) / 51790.27).toBeLessThan(0.001);

  // Save, reload and reopen the sketch: Saved, and the patterns are solved as they were.
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-status')).toContainText('ways to move');
  expect(await status(page)).not.toContain('Not solved');
  expect(hasCentre(await circleCentres(page), { x: 26, y: -20 })).toBe(true);
  expect(hasCentre(await circleCentres(page), { x: 10, y: 20 })).toBe(true);
  await page.getByTestId('sketch-cancel').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  expect(errors).toEqual([]);
});

test('Linear pattern: one Ctrl+Z removes the whole row; Escape steps back and the tool closes; refusals say what is wrong', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await startSketch(page);
  await drawHoles(page);
  await waitSettled(page);
  // Refusals, in words: Enter with nothing picked; a click on a line.
  await page.keyboard.press('Shift+P');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Click the holes or points to pattern first, then press Enter.', { exact: false })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => toolName(page)).not.toBe('patternLinear');

  // One row, then one undo: all four copies go, and the original remains.
  await pattern(page, { x: -30, y: -23 }, 'h', '5', '12');
  await expect.poll(async () => (await circleCentres(page)).length).toBe(6);
  await page.keyboard.press('Control+z');
  await waitSettled(page);
  await expect.poll(async () => (await circleCentres(page)).length).toBe(2);
  expect(await status(page)).not.toContain('Not solved');

  // Escape steps back: picks, then the tool is gone. A count of 1 refuses in words and keeps the tool open.
  await page.keyboard.press('Shift+P');
  await clickPlane(page, { x: -30, y: -23 });
  await page.keyboard.press('Enter');
  await page.keyboard.press('h');
  await page.keyboard.type('1');
  await page.keyboard.press('Tab');
  await page.keyboard.type('12');
  await page.keyboard.press('Enter');
  await expect(page.getByText('A pattern needs at least two copies: raise a count.', { exact: false })).toBeVisible();
  await expect.poll(() => toolName(page)).toBe('patternLinear');
  // Typed text is cleared first, then each Escape steps back: fields, direction, picks; the next one clears the picks and the
  // one after cancels. The tool is gone within six presses.
  for (let i = 0; i < 6 && (await toolName(page)) === 'patternLinear'; i++) await page.keyboard.press('Escape');
  await expect.poll(() => toolName(page)).not.toBe('patternLinear');
  expect(await circleCentres(page)).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('Linear pattern: light theme at 1024 px, the Pattern menu on the toolbar and the hint that the count is fixed after Enter', async ({ page }) => {
  const errors = await open(page, 'light');
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await drawHoles(page);
  await waitSettled(page);
  // The Pattern split button sits beside Mirror, or is in More when the row is narrow. Either way it is reachable.
  const toolbar = page.getByTestId('sketch-toolbar');
  await expect(toolbar).toBeVisible();
  const grouped = page.getByTestId('sketch-group-pattern');
  if ((await grouped.count()) > 0) {
    await grouped.locator('[data-testid="sketch-group-pattern-menu"]').click();
    await expect(page.getByRole('menuitemradio', { name: /Linear/ })).toBeVisible();
    await page.keyboard.press('Escape');
  } else {
    await page.getByTestId('sketch-more-button').click();
    await expect(page.getByRole('menuitemradio', { name: /Linear/ })).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await page.keyboard.press('Shift+P');
  await clickPlane(page, { x: -30, y: -23 });
  await page.keyboard.press('Enter');
  await page.keyboard.press('v');
  await page.mouse.move(60, 700);
  await expect(page.getByTestId('sketch-box-hint')).toContainText('count is fixed after Enter');
  await page.screenshot({ path: SHOT('pattern-light-1024.png') });
  expect(errors).toEqual([]);
});

/** Extrudes the finished sketch 10 mm by its outer boundary: the region with its holes left open, not the holes' own discs. */
async function extrudeOuter(page: Page): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  const boxes = page.locator('input[data-testid^="region-sk_"]');
  let outer = 0;
  for (let i = 0; i < (await boxes.count()); i++) {
    const row = await boxes.nth(i).evaluate((el) => (el.closest('label') ?? el.parentElement)?.textContent ?? '');
    if (row.includes('outer boundary')) {
      await boxes.nth(i).check();
      outer++;
    }
  }
  expect(outer).toBe(1);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

/** The hole centres (circles of radius below 10 mm, so the construction circle about the centre is not one of them). */
async function holeCentres(page: Page): Promise<Pt[]> {
  const ents = (await snapshot(page))!.entities;
  const pts = (id: string) => ents.find((e) => e.id === id && e.kind === 'point');
  return ents
    .filter((e) => e.kind === 'circle' && (e.radius ?? 0) < 10)
    .map((c) => ({ x: pts(c.center!)!.x!, y: pts(c.center!)!.y! }));
}

test('Circular pattern at 1280 px: six holes on a circle of radius 25 mm about a centre point, solved, extruded to the volume by hand; the hole resized afterwards', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await startSketch(page);
  // The plate 80 by 80 mm; the centre point at the origin; one hole of radius 3 at (0, 25).
  await rect(page, { x: -40, y: -40 }, { x: 40, y: 40 });
  await page.keyboard.press('p');
  await clickPlane(page, { x: 0, y: 0 });
  await page.keyboard.press('Escape');
  await waitSettled(page);
  await circle(page, { x: 0, y: 25 }, { x: 0, y: 22 });
  await waitSettled(page);

  // The pattern first: the hole picked on its bottom edge, Enter, the centre point, then 6 (the original counts) and the
  // angle left empty: a full circle. The original's diameter is dimensioned after, so no label covers the picks.
  await page.keyboard.press('Shift+G');
  await expect.poll(() => toolName(page)).toBe('patternCircular');
  await clickPlane(page, { x: 0, y: 22 });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('sketch-box-hint')).toContainText('Click the centre point of the pattern');
  await clickPlane(page, { x: 0, y: 0 });
  await expect(page.getByTestId('sketch-box-hint')).toContainText('the count is fixed after Enter');
  await page.keyboard.type('6');
  await page.keyboard.press('Enter');
  await expect.poll(() => toolName(page)).not.toBe('patternCircular');
  await waitSettled(page);
  await diameter(page, { x: 0, y: 28 }, { x: 20, y: -30 }, '6');
  await waitSettled(page);

  await page.screenshot({ path: SHOT('circular-dark-1280.png') });
  // Six holes at 60 degree steps from 90 degrees, 25 mm from the centre.
  const centres = await holeCentres(page);
  expect(centres).toHaveLength(6);
  for (let k = 0; k < 6; k++) {
    const a = ((90 + 60 * k) * Math.PI) / 180;
    expect(hasCentre(centres, { x: 25 * Math.cos(a), y: 25 * Math.sin(a) })).toBe(true);
  }
  expect(await status(page)).not.toContain('Not solved');

  // Extruded 10 mm: the plate with six holes of radius 3. By hand: 80 x 80 x 10 = 64000 mm3, less 6 x pi x 3^2 x 10 = 1696.46
  // mm3: 62303.54 mm3.
  await page.getByTestId('sketch-finish').click();
  await extrudeOuter(page);
  await expect.poll(async () => Math.abs(((await bodyVolumes(page))[0] ?? 0) - (64000 - 6 * Math.PI * 9 * 10)) / 62303.54).toBeLessThan(0.001);

  // The original's diameter 6 to 8: the other five follow to radius 4. By hand: 64000 - 6 x pi x 4^2 x 10 = 64000 - 3015.93 =
  // 60984.07 mm3.
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  const sizes = ((await snapshot(page))!.constraints as SketchCon[]).filter((c) => c.constraint.kind === 'diameter');
  await editSize(page, sizes[0]!.id, '8');
  await waitSettled(page);
  expect(await status(page)).not.toContain('Not solved');
  expect(await circleRadii(page)).toEqual(expect.arrayContaining([4, 4, 4, 4, 4, 4]));
  await page.getByTestId('sketch-finish').click();
  await expect.poll(async () => Math.abs(((await bodyVolumes(page))[0] ?? 0) - (64000 - 6 * Math.PI * 16 * 10)) / 60984.07).toBeLessThan(0.001);
  expect(errors).toEqual([]);
});

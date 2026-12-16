// P3-10: a size in a sketch can read a parameter by name. A parameter "width" = 60 mm drives a sketch size; the sketch and
// the solid follow when the parameter changes, one undo step at a time. Real clicks, real keys, at 1280 px.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test-results/sketch-named-sizes';
type Pt = { x: number; y: number };

interface SketchModeHook {
  snapshot(): { entities: { id: string; kind: string }[]; constraints: { id: string; constraint: { kind: string; value?: { expr: string } } }[] } | null;
  planeToPixel(p: Pt): Pt | null;
}
interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
  modelling(): {
    document: {
      parameters: { id: string; name: string; expr: string; kind: string }[];
      features: { kind: string; constraints?: { constraint: { kind: string; value?: { expr: string } } }[] }[];
    };
  };
}
type HookWindow = { __sketchMode: SketchModeHook; __sketchStudio: StudioHook };

// The mission's real-app size: 1280 px wide.
test.use({ viewport: { width: 1280, height: 800 } });

const RECT_VOLUME = (w: number, h: number, depth: number) => w * h * depth;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('sketch-named-sizes-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('sketch-named-sizes-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  mkdirSync(SHOTS, { recursive: true });
  return errors;
}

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

/** The stored expression of every sketch size in the document, in document order. */
async function sketchExprs(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const doc = (window as unknown as HookWindow).__sketchStudio.modelling().document;
    return doc.features
      .filter((f) => f.kind === 'sketch')
      .flatMap((f) => (f.constraints ?? []).map((c) => c.constraint.value?.expr).filter((e): e is string => typeof e === 'string'));
  });
}

/** The stored expression of every size in the open sketch, in order. */
async function liveSizeExprs(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    ((window as unknown as HookWindow).__sketchMode.snapshot()?.constraints ?? [])
      .filter((c) => /Distance|radius|diameter|angle/.test(c.constraint.kind))
      .map((c) => c.constraint.value?.expr ?? ''),
  );
}

async function bodyVolume(page: Page): Promise<{ volume: number; x: number }> {
  return page.evaluate(() => {
    const bodies = Object.values((window as unknown as HookWindow).__sketchStudio.bodies());
    const b = bodies[0];
    if (!b) return { volume: -1, x: -1 };
    return { volume: b.volume, x: b.bounds.max[0]! - b.bounds.min[0]! };
  });
}

async function addParameter(page: Page, name: string, expr: string): Promise<void> {
  // The add form opens from the section's "Add a parameter" button (the form is not on the page until then).
  if (!(await page.getByTestId('param-new-name').isVisible())) await page.getByRole('button', { name: 'Add a parameter' }).click();
  await page.getByTestId('param-new-name').fill(name);
  await page.getByTestId('param-new-expr').fill(expr);
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId(`param-row-${name}`)).toBeVisible();
}

/** A 60 x 40 rectangle on the Top plane, dimensioned with the width as the name "width" and the height as 40 mm. */
async function sketchNamedRectangle(page: Page, finish = true): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: -20 });
  await clickPlane(page, { x: 0, y: -30 });
  await page.keyboard.type('width');
  await page.keyboard.press('Enter');
  await expect.poll(() => liveSizeExprs(page)).toEqual(['width']);
  await page.keyboard.press('d');
  await clickPlane(page, { x: 30, y: 0 });
  await clickPlane(page, { x: 42, y: 0 });
  await page.keyboard.type('40');
  await page.keyboard.press('Enter');
  await expect.poll(() => liveSizeExprs(page)).toEqual(['width', '40 mm']);
  // The size that reads the name is marked "fx" and shows the parameter's value.
  await expect(page.locator('[data-testid="sketch-dimension"]', { hasText: 'fx 60' })).toHaveCount(1);
  await shot(page, 'label-fx');
  if (!finish) return;
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

async function extrudeAll(page: Page, distance = '10 mm'): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.locator('input[data-testid^="region-sk_"]').first().check();
  await page.getByTestId('field-distance').fill(distance);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
}

test.describe('a size reads a parameter by name', () => {
  test('width drives the sketch and the solid; a change is one undo step; save and reload keep it', async ({ page }) => {
    test.setTimeout(180000);
    const errors = await open(page);
    await addParameter(page, 'width', '60 mm');
    await sketchNamedRectangle(page);
    await shot(page, '01-named-sketch');
    await extrudeAll(page);
    await expect.poll(() => bodyVolume(page).then((b) => b.volume)).toBeCloseTo(RECT_VOLUME(60, 40, 10), 0);
    expect((await bodyVolume(page)).x).toBeCloseTo(60, 3);
    await shot(page, '02-extruded-60');

    // The parameter changes: the sketch size and the solid follow.
    await page.getByTestId('param-expr-width').fill('80 mm');
    await page.getByTestId('param-expr-width').press('Enter');
    await expect.poll(() => bodyVolume(page).then((b) => b.volume)).toBeCloseTo(RECT_VOLUME(80, 40, 10), 0);
    expect((await bodyVolume(page)).x).toBeCloseTo(80, 3);
    await shot(page, '03-extruded-80');

    // One undo step puts the 60 back, and redo takes the 80 again.
    await page.getByTestId('undo-button').click();
    await expect.poll(() => bodyVolume(page).then((b) => b.volume)).toBeCloseTo(RECT_VOLUME(60, 40, 10), 0);
    await page.getByTestId('redo-button').click();
    await expect.poll(() => bodyVolume(page).then((b) => b.volume)).toBeCloseTo(RECT_VOLUME(80, 40, 10), 0);

    // Renaming the parameter rewrites the size that uses it.
    await page.getByTestId('param-name-width').fill('w');
    await page.getByTestId('param-name-width').press('Enter');
    await expect(page.getByTestId('param-row-w')).toBeVisible();
    await expect.poll(() => sketchExprs(page)).toEqual(['w', '40 mm']);
    await expect.poll(() => bodyVolume(page).then((b) => b.volume)).toBeCloseTo(RECT_VOLUME(80, 40, 10), 0);

    // Saved, reloaded: the name, the expression and the solid all come back.
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('save-status')).toHaveText('Saved');
    await page.reload();
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    await expect(page.getByTestId('param-row-w')).toBeVisible();
    await expect.poll(() => sketchExprs(page)).toEqual(['w', '40 mm']);
    await expect.poll(() => bodyVolume(page).then((b) => b.volume)).toBeCloseTo(RECT_VOLUME(80, 40, 10), 0);
    await shot(page, '04-reloaded');

    expect(errors).toEqual([]);
  });
});

/** Opens the box of the size on the bottom edge (it already reads "width") with its text selected. */
async function openBottomEdgeBox(page: Page): Promise<void> {
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: -20 });
  await clickPlane(page, { x: 0, y: -30 });
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('width');
  await page.keyboard.press('ControlOrMeta+a');
}

test.describe('typing a name in a size', () => {
  test('an unknown name, a wrong unit and a zero are refused in words; the text is kept until Escape', async ({ page }) => {
    test.setTimeout(180000);
    await open(page);
    await addParameter(page, 'width', '60 mm');
    await sketchNamedRectangle(page, false);
    await openBottomEdgeBox(page);

    await page.keyboard.type('widht');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sketch-dimension-error')).toContainText('Did you mean width?');
    await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('widht');

    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('30 deg');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sketch-dimension-error')).toContainText('That is an angle');

    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('0');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sketch-dimension-error')).toContainText('greater than zero');
    await shot(page, '05-refused');

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sketch-dimension-input')).toHaveCount(0);
    expect(await liveSizeExprs(page)).toEqual(['width', '40 mm']);
    await page.getByTestId('sketch-finish').click();
  });

  test('suggestions: arrow keys choose a name and Enter completes it; Enter with none chosen commits what was typed', async ({ page }) => {
    test.setTimeout(180000);
    await open(page);
    await addParameter(page, 'width', '60 mm');
    await sketchNamedRectangle(page, false);
    await openBottomEdgeBox(page);

    await page.keyboard.type('wi');
    const list = page.getByTestId('sketch-name-suggestions');
    await expect(list).toBeVisible();
    await expect(list.getByRole('option')).toHaveText(['width']);
    await page.keyboard.press('ArrowDown');
    await expect(list.locator('.is-chosen')).toHaveText('width');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('width');
    await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
    await expect(list).toBeHidden();

    // Mouse: a suggestion clicked completes the name in place, and the box stays open.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('ht');
    await expect(list).toBeHidden();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('wi');
    await list.getByRole('option', { name: 'width' }).click();
    await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('width');
    await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
    await shot(page, '06-suggest');

    // Enter with no suggestion chosen commits what was typed: "wi" is not a name, so the commit is refused.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('wi');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sketch-dimension-error')).toContainText('no value called wi');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sketch-dimension-input')).toHaveCount(0);
    expect(await liveSizeExprs(page)).toEqual(['width', '40 mm']);
    await page.getByTestId('sketch-finish').click();
  });

  test('a named size opens for edit as its expression, and a parameter in use refuses its own delete in words', async ({ page }) => {
    test.setTimeout(180000);
    await open(page);
    await addParameter(page, 'width', '60 mm');
    await sketchNamedRectangle(page, false);
    const label = page.locator('[data-testid="sketch-dimension"]', { hasText: 'fx 60' });
    await label.dblclick();
    await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('width');
    await page.keyboard.press('Escape');
    await page.getByTestId('sketch-finish').click();

    await extrudeAll(page);
    await expect(page.getByTestId('param-users-width')).toContainText('Used by');
    await page.getByTestId('param-delete-width').click();
    await expect(page.getByTestId('param-refusal-width')).toContainText('width');
    await expect(page.getByTestId('param-row-width')).toBeVisible();
  });
});

/** Each body's extent along x, sorted: a width the solids follow. */
async function bodyWidths(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    Object.values((window as unknown as HookWindow).__sketchStudio.bodies())
      .map((b) => Math.round((b.bounds.max[0]! - b.bounds.min[0]!) * 1000) / 1000)
      .sort((a, b) => a - b),
  );
}

test.describe('the suggestion list stays on screen', () => {
  test('at 1280 px the list is fully inside the view for a box opened on each edge', async ({ page }) => {
    test.setTimeout(180000);
    await open(page);
    await addParameter(page, 'width', '60 mm');
    await sketchNamedRectangle(page, false);
    const canvas = await page.getByTestId('viewport-canvas').boundingBox();
    if (!canvas) throw new Error('no viewport canvas');
    const edges: [string, Pt, Pt][] = [
      ['bottom', { x: 0, y: -20 }, { x: 0, y: -30 }],
      ['right', { x: 30, y: 0 }, { x: 42, y: 0 }],
      ['top', { x: 0, y: 20 }, { x: 0, y: 30 }],
      ['left', { x: -30, y: 0 }, { x: -42, y: 0 }],
    ];
    for (const [name, pick, place] of edges) {
      await page.keyboard.press('d');
      await clickPlane(page, pick);
      await clickPlane(page, place);
      await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type('wi');
      const list = page.getByTestId('sketch-name-suggestions');
      await expect(list).toBeVisible();
      const box = await list.boundingBox();
      if (!box) throw new Error(`no suggestion list for the ${name} edge`);
      expect(box.x, `${name}: left edge in view`).toBeGreaterThanOrEqual(canvas.x);
      expect(box.y, `${name}: top edge in view`).toBeGreaterThanOrEqual(canvas.y);
      expect(box.x + box.width, `${name}: right edge in view`).toBeLessThanOrEqual(canvas.x + canvas.width);
      expect(box.y + box.height, `${name}: bottom edge in view`).toBeLessThanOrEqual(canvas.y + canvas.height);
      await shot(page, `10-suggest-${name}`);
      // The first Escape closes the list; the second cancels the box, so no size is made.
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('sketch-dimension-input')).toHaveCount(0);
    }
    expect(await liveSizeExprs(page)).toEqual(['width', '40 mm']);
  });
});

test.describe('two closed sketches that use one parameter', () => {
  test('both sketches re-solve and both solids follow the parameter; one undo restores both', async ({ page }) => {
    test.setTimeout(240000);
    const errors = await open(page);
    await addParameter(page, 'width', '60 mm');

    // Sketch 1 on Top: 60 x 40, extruded 10 mm.
    await sketchNamedRectangle(page);
    await extrudeAll(page);
    await expect.poll(() => bodyWidths(page)).toEqual([60]);

    // Sketch 2 on Front, above the first solid: 60 wide (named "width") x 20 high, extruded 5 mm.
    await page.getByTestId('sketch-start').click();
    await page.locator('[data-reference-id="plane-xz"]').first().click();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settle(page);
    await page.keyboard.press('r');
    await clickPlane(page, { x: -30, y: 30 });
    await clickPlane(page, { x: 30, y: 50 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('d');
    await clickPlane(page, { x: 0, y: 30 });
    await clickPlane(page, { x: 0, y: 20 });
    await page.keyboard.type('width');
    await page.keyboard.press('Enter');
    await expect.poll(() => liveSizeExprs(page)).toEqual(['width']);
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    await extrudeAll(page, '5 mm');
    await expect.poll(() => bodyWidths(page)).toEqual([60, 60]);
    await shot(page, '09-two-sketches-60');

    // The one parameter changes: both closed sketches re-solve, and both solids follow.
    await page.getByTestId('param-expr-width').fill('80 mm');
    await page.getByTestId('param-expr-width').press('Enter');
    await expect.poll(() => bodyWidths(page)).toEqual([80, 80]);
    await expect.poll(() => sketchExprs(page)).toEqual(['width', '40 mm', 'width']);

    // One undo step restores both.
    await page.getByTestId('undo-button').click();
    await expect.poll(() => bodyWidths(page)).toEqual([60, 60]);
    await expect.poll(() => sketchExprs(page)).toEqual(['width', '40 mm', 'width']);
    expect(errors).toEqual([]);
  });
});

test.describe('a value that makes the sketch impossible', () => {
  test('a hole sized by a parameter that goes negative: the feature says so, the last good solid stays, and a positive value returns', async ({ page }) => {
    test.setTimeout(180000);
    const errors = await open(page);
    await addParameter(page, 'width', '60 mm');
    await addParameter(page, 'hole', '10 mm');
    await sketchNamedRectangle(page, false);
    // A circle of radius 5 inside the rectangle, its diameter named "hole".
    await page.keyboard.press('Escape');
    await page.keyboard.press('c');
    await clickPlane(page, { x: 0, y: 0 });
    await clickPlane(page, { x: 5, y: 0 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('d');
    await clickPlane(page, { x: 0, y: 5 });
    await clickPlane(page, { x: 0, y: 12 });
    await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
    await page.keyboard.type('hole');
    await page.keyboard.press('Enter');
    await expect.poll(() => liveSizeExprs(page)).toEqual(['width', '40 mm', 'hole']);
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);

    await extrudeLargest(page);
    const good = 60 * 40 * 10 - Math.PI * 5 * 5 * 10;
    await expect.poll(() => bodyVolume(page).then((b) => Math.abs(b.volume - good) / good)).toBeLessThan(0.001);

    await page.getByTestId('param-expr-hole').fill('-4 mm');
    await page.getByTestId('param-expr-hole').press('Enter');
    await expect.poll(() => featureErrors(page)).toContainEqual('Sketch 1: the diameter "hole" is -4 mm. A size must be greater than zero.');
    // The feature row names the sketch ("Sketch 1" with its "Failed" status) and says the size in words.
    await expect(page.getByText('The diameter "hole" is -4 mm. A size must be greater than zero.').first()).toBeVisible();
    // The last good solid stays on screen: the impossible value does not replace it with a different shape.
    expect(Math.abs((await bodyVolume(page)).volume - good) / good).toBeLessThan(0.001);
    await shot(page, '08-impossible');

    await page.getByTestId('param-expr-hole').fill('6 mm');
    await page.getByTestId('param-expr-hole').press('Enter');
    await expect.poll(() => featureErrors(page)).toEqual([]);
    const back = 60 * 40 * 10 - Math.PI * 3 * 3 * 10;
    await expect.poll(() => bodyVolume(page).then((b) => Math.abs(b.volume - back) / back)).toBeLessThan(0.001);
    expect(errors).toEqual([]);
  });
});

/** The solved geometry snapshot, as the callbacks read it (their logic is inlined in page.evaluate). */
type SnapLike = { entities?: { id: string; kind: string; x?: number; y?: number }[]; states?: { points: Record<string, { x: number; y: number }> | null } } | null;

/** The messages of every failed feature in the latest run. */
async function featureErrors(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const m = (window as unknown as HookWindow).__sketchStudio.modelling() as unknown as { features: Record<string, { state: string; message?: string }> };
    return Object.values(m.features)
      .filter((f) => f.state === 'error')
      .map((f) => f.message ?? '');
  });
}

/** Extrudes the region with the largest area (the rectangle, not the hole in it) 10 mm. */
async function extrudeLargest(page: Page): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  const regions = page.locator('input[data-testid^="region-sk_"]');
  const areas = await regions.evaluateAll((els) =>
    els.map((el) => Number(((el.parentElement?.textContent ?? '').match(/([\d,.]+) mm²/)?.[1] ?? '0').replace(/,/g, ''))),
  );
  const largest = areas.indexOf(Math.max(...areas));
  await regions.nth(largest).check();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
}

test.describe('arc and slot typed sizes, with plain numbers', () => {
  test('an arc typed radius 10 is 10 mm around its centre; a slot typed width 8 is 8 mm across', async ({ page }) => {
    test.setTimeout(180000);
    await open(page);
    await page.getByTestId('sketch-start').click();
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settle(page);

    // Arc by centre: the centre is clicked, the radius typed, then the start and the end are clicked.
    await page.keyboard.press('Shift+A');
    await clickPlane(page, { x: -40, y: 0 });
    await page.keyboard.type('10');
    await page.keyboard.press('Enter');
    await clickPlane(page, { x: -30, y: 0 });
    await clickPlane(page, { x: -40, y: 10 });
    await page.keyboard.press('Escape');
    // The arc's solved radius is the typed 10 mm: the distance from its centre to its start.
    const arcRadius = await page.evaluate(() => {
      const snap = (window as unknown as HookWindow).__sketchMode.snapshot() as unknown as SnapLike;
      const pts: Record<string, { x: number; y: number }> = {};
      if (snap?.states?.points) Object.assign(pts, snap.states.points);
      else for (const e of snap?.entities ?? []) if (e.kind === 'point') pts[e.id] = { x: e.x ?? 0, y: e.y ?? 0 };
      const arc = (snap?.entities ?? []).find((e) => e.kind === 'arc') as unknown as { center: string; start: string } | undefined;
      if (!arc) return null;
      const c = pts[arc.center];
      const a = pts[arc.start];
      return c && a ? Math.hypot(a.x - c.x, a.y - c.y) : null;
    });
    expect(arcRadius).toBeCloseTo(10, 3);

    // Slot: two end centres, then a typed width of 8 mm.
    await page.keyboard.press('s');
    await clickPlane(page, { x: -20, y: -30 });
    await clickPlane(page, { x: 20, y: -30 });
    await page.keyboard.type('8');
    await page.keyboard.press('Enter');
    // The slot's solved points span the typed 8 mm across its width, measured on the slot alone.
    await expect.poll(async () => page.evaluate(() => {
      const snap = (window as unknown as HookWindow).__sketchMode.snapshot() as unknown as SnapLike;
      const pts: { x: number; y: number }[] = snap?.states?.points ? Object.values(snap.states.points) : (snap?.entities ?? []).filter((e) => e.kind === 'point').map((e) => ({ x: e.x ?? 0, y: e.y ?? 0 }));
      // The slot is the points to the right of the arc (the arc sits at x = -40).
      const ys = pts.filter((p) => p.x > -20).map((p) => p.y);
      return ys.length === 0 ? 0 : Math.round((Math.max(...ys) - Math.min(...ys)) * 1000) / 1000;
    })).toBeCloseTo(8, 2);
    await shot(page, '07-arc-slot');
    await page.keyboard.press('Escape');
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  });
});

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

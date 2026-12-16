// P3-05/06 in the real app, with the real solver: a rectangle and a circle on Top, constraints that move the shapes,
// one impossible constraint refused in words, one deleted and undone, then finished and extruded. Real mouse and keys.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Pt = { x: number; y: number };

interface RawEntity {
  id: string;
  kind: string;
  x?: number;
  y?: number;
  start?: string;
  end?: string;
  center?: string;
  radius?: number;
}

interface SnapshotShape {
  entities: RawEntity[];
  states: { points: Record<string, Pt> | null; radii: Record<string, number> | null; status: string };
  constraints: { id: string; constraint: { kind: string } }[];
}

interface SketchModeHook {
  snapshot(): SnapshotShape | null;
  planeToPixel(p: Pt): Pt | null;
}

interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
  workspace(): { mode: { kind: string } };
}

/** The debug hooks, typed locally: the other e2e specs declare the same globals with other shapes. */
interface LocalWindow {
  __sketchMode: SketchModeHook;
  __sketchStudio: StudioHook;
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('sketch-real-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('sketch-real-init', '1');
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

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function key(page: Page, k: string): Promise<void> {
  await page.keyboard.press(k);
}

/** The solved geometry: point positions (the stored ones where no solve has moved them) and the raw entities. */
async function geometry(page: Page): Promise<{ pts: Record<string, Pt>; radii: Record<string, number>; entities: RawEntity[]; constraints: string[] }> {
  return page.evaluate(() => {
    const snap = (window as unknown as LocalWindow).__sketchMode.snapshot();
    if (!snap) throw new Error('no sketch');
    const pts: Record<string, Pt> = {};
    for (const e of snap.entities) if (e.kind === 'point' && e.x !== undefined && e.y !== undefined) pts[e.id] = { x: e.x, y: e.y };
    for (const [id, p] of Object.entries(snap.states.points ?? {})) pts[id] = p;
    const radii: Record<string, number> = {};
    for (const e of snap.entities) if (e.kind === 'circle' && e.radius !== undefined) radii[e.id] = e.radius;
    for (const [id, r] of Object.entries(snap.states.radii ?? {})) radii[id] = r;
    return { pts, radii, entities: snap.entities, constraints: snap.constraints.map((c) => c.constraint.kind) };
  });
}

function lineEnds(g: { pts: Record<string, Pt>; entities: RawEntity[] }, kind: 'line'): { id: string; a: Pt; b: Pt }[] {
  return g.entities
    .filter((e) => e.kind === kind && e.start && e.end)
    .map((e) => ({ id: e.id, a: g.pts[e.start!]!, b: g.pts[e.end!]! }));
}

const near = (p: Pt, q: Pt, tol = 0.05) => Math.hypot(p.x - q.x, p.y - q.y) <= tol;
const midOf = (l: { a: Pt; b: Pt }): Pt => ({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 });
/** The rectangle's edges in drawing order: 0 bottom, 1 right, 2 top, 3 left. Read live, since the solve moves them. */
const edge = (g: Awaited<ReturnType<typeof geometry>>, i: number) => lineEnds(g, 'line')[i]!;

test('a sketch on Top with real constraints: shapes move, an impossible one is refused, one is deleted and undone, then extruded', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);

  // Rectangle (-30,-20) to (30,20), and a circle of radius 5 at the origin.
  await key(page, 'r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await key(page, 'Escape');
  await key(page, 'c');
  await clickPlane(page, { x: 0, y: 0 });
  await clickPlane(page, { x: 5, y: 0 });
  await key(page, 'Escape');
  // The circle's radius is 5 mm: dimensioned, so the tangent moves its centre and does not grow it.
  await key(page, 'd');
  await clickPlane(page, { x: 0, y: 5 });
  await clickPlane(page, { x: 0, y: 12 });
  await expect(page.getByTestId('sketch-dimension-input')).toBeFocused();
  // Placed from the edge, a circle is dimensioned by its diameter: 10 mm is the radius of 5.
  await page.keyboard.type('10');
  await key(page, 'Enter');
  await expect.poll(async () => (await geometry(page)).constraints.includes('diameter')).toBe(true);
  await key(page, 'Escape');
  // Dimension the rectangle to 60 by 40 first, as a designer would, so the constraints move the loose line, not the box.
  await key(page, 'd');
  await clickPlane(page, { x: 0, y: -20 });
  await clickPlane(page, { x: 0, y: -30 });
  await page.keyboard.type('60');
  await key(page, 'Enter');
  await key(page, 'd');
  await clickPlane(page, { x: 30, y: 0 });
  await clickPlane(page, { x: 42, y: 0 });
  await page.keyboard.type('40');
  await key(page, 'Enter');
  await key(page, 'Escape');
  // A loose line from (-50,10) to (-40,14), for the constraints to move.
  await key(page, 'l');
  await clickPlane(page, { x: -50, y: 10 });
  await clickPlane(page, { x: -40, y: 14 });
  await key(page, 'Escape');
  await expect.poll(async () => (await geometry(page)).entities.filter((e) => e.kind === 'line').length).toBe(5);

  const lengthOf = (g: Awaited<ReturnType<typeof geometry>>, id: string) => {
    const l = lineEnds(g, 'line').find((x) => x.id === id)!;
    return Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
  };
  // The loose line is the fifth line (after the four rectangle edges). Helper lines are added after it.
  const loose = async () => lineEnds(await geometry(page), 'line')[4]!;
  const before = await loose();
  const leftEdge = lineEnds(await geometry(page), 'line')[3]!;
  expect(leftEdge.a.x).toBeCloseTo(-30, 3);

  // Equal: the loose line and the left edge end up the same length. The rectangle is not dimensioned, so the solve
  // moves its edges as little as it can to make this true.
  await key(page, 'q');
  await clickPlane(page, { x: (before.a.x + before.b.x) / 2, y: (before.a.y + before.b.y) / 2 });
  await clickPlane(page, midOf(edge(await geometry(page), 3)));
  await expect(page.getByTestId('sketch-message')).toHaveCount(0);
  await expect.poll(async () => {
    const g = await geometry(page);
    return Math.abs(lengthOf(g, (await loose()).id) - lengthOf(g, leftEdge.id));
  }).toBeLessThan(0.05);
  await key(page, 'Escape');

  // Parallel: the loose line becomes horizontal, like the top edge.
  await key(page, 'k');
  await clickPlane(page, midOf(await loose()));
  await clickPlane(page, midOf(edge(await geometry(page), 2)));
  await expect.poll(async () => {
    const l = await loose();
    return Math.abs(l.a.y - l.b.y);
  }).toBeLessThan(0.05);
  await key(page, 'Escape');

  // Two helper lines outside the rectangle: a vertical line Z at x = 60 (for the tangent), and a short line Q (for the midpoint).
  await key(page, 'l');
  await clickPlane(page, { x: 60, y: -40 });
  await clickPlane(page, { x: 60, y: -10 });
  await key(page, 'Escape');
  await key(page, 'l');
  await clickPlane(page, { x: 70, y: -40 });
  await clickPlane(page, { x: 70, y: -30 });
  await key(page, 'Escape');
  const zLine = async () => lineEnds(await geometry(page), 'line')[5]!;

  // Coincident: the start of the loose line onto the end of Z.
  const looseNow = await loose();
  await key(page, 'o');
  await clickPlane(page, looseNow.a);
  await clickPlane(page, (await zLine()).b);
  await expect.poll(async () => near((await loose()).a, (await zLine()).b)).toBe(true);
  await key(page, 'Escape');

  // Tangent: the circle touches Z, so its centre moves away from the origin, to one radius from Z.
  await key(page, 'u');
  await clickPlane(page, { x: 5, y: 0 });
  await clickPlane(page, midOf(await zLine()));
  await expect.poll(async () => {
    const g = await geometry(page);
    const circle = g.entities.find((e) => e.kind === 'circle')!;
    const c = g.pts[circle.center!]!;
    // Tangent: the centre is one radius from the line. The radius is free, so it is read from the solved circle.
    const r = g.radii[circle.id]!;
    return Math.abs(Math.abs(c.x - (await zLine()).a.x) - r);
  }).toBeLessThan(0.05);
  await key(page, 'Escape');

  // Midpoint: the start of Q moves to the middle of the loose line.
  await key(page, 'm');
  await clickPlane(page, { x: 70, y: -40 });
  await clickPlane(page, midOf(await loose()));
  await expect.poll(async () => {
    const g = await geometry(page);
    const q = lineEnds(g, 'line').at(-1)!;
    return near(q.a, midOf(lineEnds(g, 'line')[4]!));
  }).toBe(true);
  await key(page, 'Escape');

  // Impossible in words: the top edge is already horizontal, so it cannot be made vertical.
  await key(page, 'i');
  await clickPlane(page, midOf(edge(await geometry(page), 2)));
  await expect(page.getByTestId('sketch-message')).toHaveText('This line is already horizontal.');
  await key(page, 'Escape');
  await expect(page.getByTestId('sketch-message')).toHaveCount(0);

  // Delete one: the parallel symbol is selected by a click, deleted, then the delete is undone with the shortcut.
  const parallelCount = async () => (await geometry(page)).constraints.filter((k) => k === 'parallel').length;
  expect(await parallelCount()).toBe(1);
  await page.locator('[data-testid="sketch-badge"][title="Parallel"]').click();
  await key(page, 'Delete');
  await expect.poll(parallelCount).toBe(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(parallelCount).toBe(1);

  await page.screenshot({ path: 'test-results/sketch-real-app/constraints.png' });

  // Finish and extrude 10 mm: the sketch becomes a part with one body.
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.workspace().mode.kind)).toBe('part');
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  const regions = page.locator('input[data-testid^="region-sk_"]');
  const areas = await regions.evaluateAll((els) =>
    els.map((el) => Number(((el.parentElement?.textContent ?? '').match(/([\d,.]+) mm²/)?.[1] ?? '0').replace(/,/g, ''))),
  );
  await regions.nth(areas.indexOf(Math.max(...areas))).check();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(async () => Object.keys(await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.bodies())).length).toBe(1);
  const [body] = Object.values(await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.bodies()));
  expect(body!.bounds.max[2]! - body!.bounds.min[2]!).toBeCloseTo(10, 3);

  expect(errors).toEqual([]);
});

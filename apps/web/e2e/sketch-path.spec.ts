// P3-02 browser path with real mouse and keyboard input in the app (not the dev page): start on a plane in the
// viewport, Front and Right, Shift+S, Cancel, Escape, undo and redo inside a sketch, one undo outside, reopen by
// double-click and change a dimension, and an impossible value. Screenshots go to test-results/sketch-path.

import { expect, test, type ConsoleMessage, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test-results/sketch-path';
type Pt = { x: number; y: number };

interface SketchModeHook {
  state(): { phase: string; sketchId: string | null; planeLabel: string; status: string; message: string | null };
  snapshot(): { pending: number; entities: { id: string; kind: string }[]; constraints: { id: string; constraint: { kind: string; value?: { expr: string } } }[] } | null;
  planeToPixel(p: Pt): Pt | null;
  tool(): string;
}
interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number }>;
}
type HookWindow = { __sketchMode: SketchModeHook; __sketchStudio: StudioHook };

async function open(page: Page, theme: 'dark' | 'light' = 'dark'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript((t) => {
    if (!window.sessionStorage.getItem('sketch-path-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('sketch-path-init', '1');
    }
  }, theme);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  mkdirSync(SHOTS, { recursive: true });
  return errors;
}

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchStudio.viewport().animating)).toBe(false);
}

async function planePx(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as HookWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  return px;
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await planePx(page, p);
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function shot(page: Page, name: string, theme: string): Promise<void> {
  await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` });
}

async function featureRows(page: Page): Promise<number> {
  return page.locator('[data-testid^="feature-row-"]').count();
}

async function dimensionCount(page: Page): Promise<number> {
  return (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()))?.constraints.filter((c) => 'value' in c.constraint).length ?? 0;
}

/** Draws the 60 x 40 rectangle with real clicks, using the Rectangle tool key. */
async function drawRectangle(page: Page): Promise<void> {
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()))?.entities.length ?? 0).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
}

async function labelOf(page: Page, constraintId: string): Promise<Locator> {
  return page.locator(`.sk-dim[data-constraint="${constraintId}"]`);
}

test.describe('sketch path with real input', () => {
  test('a plane is picked by clicking it in the viewport, and the sketch opens on Top', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sketch-start').click();
    await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
    await settle(page);
    // The viewport centre is the origin, and the Top plane is drawn around it. Click inside the plane, not on an axis.
    const canvas = await page.getByTestId('viewport-canvas').boundingBox();
    const cx = canvas!.x + canvas!.width / 2;
    const cy = canvas!.y + canvas!.height / 2;
    await page.mouse.move(cx - 250, cy);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
    await expect(page.getByTestId('sketch-status')).toHaveText('Empty sketch');
    await shot(page, '01-viewport-pick', 'dark');
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  });

  for (const plane of [
    { name: 'Front', id: 'plane-xz', label: 'Front' },
    { name: 'Right', id: 'plane-yz', label: 'Right' },
  ] as const) {
    test(`starting on ${plane.name} faces the plane, with x to the right`, async ({ page }) => {
      const errors = await open(page);
      await page.locator(`[data-reference-id="${plane.id}"]`).first().click();
      await page.getByTestId('sketch-start').click();
      await expect(page.getByTestId('sketch-plane')).toHaveText(plane.label);
      await settle(page);
      const origin = await planePx(page, { x: 0, y: 0 });
      const alongX = await planePx(page, { x: 20, y: 0 });
      // x to the right on screen: a larger x in the sketch is further right, with no vertical drift.
      expect(alongX.x).toBeGreaterThan(origin.x);
      expect(Math.abs(alongX.y - origin.y)).toBeLessThan(2);
      await shot(page, `02-${plane.name.toLowerCase()}`, 'dark');
      await page.keyboard.press('Escape');
      expect(errors).toEqual([]);
    });
  }

  test('Shift+S starts a sketch on the selected plane; Escape leaves the pick with nothing changed', async ({ page }) => {
    await open(page);
    const rows = await featureRows(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.keyboard.press('Shift+S');
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
    await page.getByTestId('sketch-cancel').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    expect(await featureRows(page)).toBe(rows);
    // Escape during a pick leaves the pick.
    await page.getByTestId('sketch-start').click();
    await expect(page.getByTestId('sketch-pick-prompt')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sketch-pick-prompt')).toHaveCount(0);
  });

  test('Cancel restores the document exactly, and one undo outside removes a finished sketch', async ({ page }) => {
    await open(page);
    const rows = await featureRows(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settle(page);
    await drawRectangle(page);
    await page.getByTestId('sketch-cancel').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    expect(await featureRows(page)).toBe(rows);

    // Finish, then one undo outside the sketch removes the whole sketch.
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await settle(page);
    await drawRectangle(page);
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    expect(await featureRows(page)).toBe(rows + 1);
    await page.keyboard.press('Control+z');
    await expect.poll(() => featureRows(page)).toBe(rows);
  });

  test('undo and redo inside a sketch step back one action at a time', async ({ page }) => {
    await open(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await settle(page);
    await drawRectangle(page);
    const drawn = (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()))!.entities.length;
    expect(drawn).toBeGreaterThan(0);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()))!.entities.length).toBe(0);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()))!.entities.length).toBe(drawn);
    await shot(page, '03-undo-redo', 'dark');
    await page.getByTestId('sketch-cancel').click();
  });

  test('a finished sketch reopens by double-click; 60 changes to 80; Finish rebuilds the solid with the right volume', async ({ page }) => {
    await open(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await settle(page);
    await drawRectangle(page);
    await page.keyboard.press('d');
    await clickPlane(page, { x: 0, y: -20 });
    await clickPlane(page, { x: 0, y: -30 });
    await page.keyboard.type('60');
    await page.keyboard.press('Enter');
    await expect.poll(() => dimensionCount(page)).toBe(1);
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);

    await page.locator('[data-testid^="feature-select-"]').filter({ hasText: 'Sketch 1' }).first().dblclick();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settle(page);
    const snap = await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot());
    const dim = snap!.constraints.find((c) => 'value' in c.constraint)!;
    const label = await labelOf(page, dim.id);
    await label.dblclick();
    const input = page.getByTestId('sketch-dimension-input');
    await expect(input).toBeFocused();
    await input.fill('80');
    await input.press('Enter');
    await expect(label).toHaveText('80');
    await shot(page, '04-reopened-80', 'dark');
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    // The dimensioned side is the width: the rectangle is now 80 x 40, and 10 mm deep it is 32 000 mm3.
    await page.getByTestId('new-extrude').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    const regions = page.locator('input[data-testid^="region-sk_"]');
    await expect(regions).toHaveCount(1);
    if (!(await regions.first().isChecked())) await regions.first().check();
    await page.getByTestId('field-distance').fill('10 mm');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    await expect.poll(async () => Object.values(await page.evaluate(() => (window as unknown as HookWindow).__sketchStudio.bodies())).map((b) => b.volume)).toHaveLength(1);
    const [body] = Object.values(await page.evaluate(() => (window as unknown as HookWindow).__sketchStudio.bodies()));
    expect(Math.abs(body!.volume - 32000) / 32000).toBeLessThan(0.001);
  });

  test('an impossible value keeps the last good shape and says why', async ({ page }) => {
    await open(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await settle(page);
    await drawRectangle(page);
    await page.keyboard.press('d');
    await clickPlane(page, { x: 0, y: -20 });
    await clickPlane(page, { x: 0, y: -30 });
    await page.keyboard.type('60');
    await page.keyboard.press('Enter');
    await expect.poll(() => dimensionCount(page)).toBe(1);
    const dim = (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()))!.constraints.find((c) => 'value' in c.constraint)!;
    const label = await labelOf(page, dim.id);
    await label.dblclick();
    const input = page.getByTestId('sketch-dimension-input');
    await input.fill('0');
    await input.press('Enter');
    const error = page.getByTestId('sketch-dimension-error');
    await expect(error).toBeVisible();
    await expect(error).toHaveText('A dimension must be greater than zero.');
    await shot(page, '05-impossible', 'dark');
    // The last good dimension is still 60 and the shape is still there.
    const still = (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()))!.constraints.find((c) => c.id === dim.id)!;
    expect(still.constraint.value).toEqual({ expr: '60 mm' });
    await page.keyboard.press('Escape');
    await page.getByTestId('sketch-cancel').click();
  });

  test('in a sketch, T, S, P and A pick sketch tools and nothing else; outside a sketch they keep their app commands', async ({ page }) => {
    await open(page);
    const theme0 = await page.locator('html').getAttribute('data-theme');
    // Outside a sketch: T toggles the theme, and A toggles the face filter.
    await page.keyboard.press('t');
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', theme0!);
    await page.keyboard.press('t');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme0!);
    const filterText = async () => page.getByText('Filters', { exact: false }).first().textContent();
    const filters0 = await filterText();
    await page.keyboard.press('a');
    await expect.poll(filterText).not.toBe(filters0);
    await page.keyboard.press('a');
    await expect.poll(filterText).toBe(filters0);

    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await settle(page);
    for (const [key, tool] of [['t', 'arcTangent'], ['s', 'slot'], ['p', 'point'], ['a', 'arcThreePoint']] as const) {
      await page.keyboard.press(key);
      await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchMode.tool())).toBe(tool);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme0!);
      await expect.poll(filterText).toBe(filters0);
    }
    await page.keyboard.press('Escape');
    await page.getByTestId('sketch-cancel').click();
  });

  test('a sketch edit that breaks a feature after it is shown when the sketch is finished', async ({ page }) => {
    await open(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await settle(page);
    await drawRectangle(page);
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    await page.getByTestId('new-extrude').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    const regions = page.locator('input[data-testid^="region-sk_"]');
    if (!(await regions.first().isChecked())) await regions.first().check();
    await page.getByTestId('field-distance').fill('10 mm');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

    // Reopen the sketch and delete its bottom side: the profile is now open, so the extrude cannot be rebuilt.
    await page.locator('[data-testid^="feature-select-"]').filter({ hasText: 'Sketch 1' }).first().dblclick();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settle(page);
    const bottom = await planePx(page, { x: 0, y: -20 });
    await page.mouse.move(bottom.x, bottom.y);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.press('Delete');
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()))!.entities.length).toBeLessThan(12);
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    const notice = page.getByTestId('viewport-notice');
    await expect(notice).toContainText('Note:');
    await shot(page, '06-dependent-problem', 'dark');
  });

  test.describe('dragging in the sketch', () => {
    type Ent = { id: string; kind: string; x?: number; y?: number; start?: string; end?: string; radius?: number; center?: string };
    const ents = (page: Page) => page.evaluate(() => ((window as unknown as HookWindow).__sketchMode.snapshot()?.entities ?? []) as Ent[]);

    async function openRectangle(page: Page): Promise<void> {
      await open(page);
      await page.locator('[data-reference-id="plane-xy"]').first().click();
      await page.getByTestId('sketch-start').click();
      await settle(page);
      await drawRectangle(page);
      await expect.poll(async () => (await ents(page)).filter((e) => e.kind === 'point').length).toBe(8);
    }

    async function dragPx(page: Page, from: Pt, to: Pt): Promise<void> {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let i = 1; i <= 8; i++) {
        await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
      }
      await page.mouse.up();
    }

    const near = (a: number, b: number) => Math.abs(a - b) < 0.05;

    test('a free corner moves with the pointer, and one undo returns it', async ({ page }) => {
      await openRectangle(page);
      const before = await ents(page);
      const corner = before.find((e) => e.kind === 'point' && near(e.x!, 30) && near(e.y!, 20))!;
      const from = await planePx(page, { x: 30, y: 20 });
      const to = await planePx(page, { x: 40, y: 28 });
      await dragPx(page, from, to);
      // The rectangle has no sizes and no fixed corner, so the corner reaches the pointer: x 40 and y 28 (within a snap step).
      await expect.poll(async () => (await ents(page)).find((e) => e.id === corner.id)!.y).toBeGreaterThan(26);
      expect((await ents(page)).find((e) => e.id === corner.id)!.x).toBeCloseTo(40, 0);
      expect((await ents(page)).find((e) => e.id === corner.id)!.y).toBeCloseTo(28, 0);
      await expect.poll(async () => (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()!.pending))).toBe(0);
      await shot(page, '07-drag-corner', 'dark');
      await page.keyboard.press('Control+z');
      await expect.poll(async () => (await ents(page)).find((e) => e.id === corner.id)!.y).toBeCloseTo(20, 1);
      expect((await ents(page)).length).toBe(before.length);
    });

    test('a horizontal side moves at right angles to itself, and one undo returns both ends', async ({ page }) => {
      await openRectangle(page);
      const before = await ents(page);
      const pt = (x: number, y: number) => before.find((e) => e.kind === 'point' && near(e.x!, x) && near(e.y!, y))!;
      const a = pt(-30, 20);
      const b = pt(30, 20);
      // Grab the top side away from the axes, and drag it up.
      const from = await planePx(page, { x: 0, y: 20 });
      await dragPx(page, from, await planePx(page, { x: 0, y: 28 }));
      // The top side is horizontal and its sides are vertical: it moves up, and both ends move with it.
      await expect.poll(async () => (await ents(page)).find((e) => e.id === a.id)!.y).toBeGreaterThan(26);
      const now = await ents(page);
      expect(now.find((e) => e.id === a.id)!.y).toBeCloseTo(now.find((e) => e.id === b.id)!.y!, 3);
      expect(now.find((e) => e.id === a.id)!.x).toBeCloseTo(-30, 1);
      await page.keyboard.press('Control+z');
      await expect.poll(async () => (await ents(page)).find((e) => e.id === a.id)!.y).toBeCloseTo(20, 1);
    });

    test('a circle radius follows the pointer, and one undo returns it', async ({ page }) => {
      await openRectangle(page);
      await page.keyboard.press('c');
      await clickPlane(page, { x: 0, y: 0 });
      await clickPlane(page, { x: 5, y: 0 });
      await page.keyboard.press('Escape');
      await expect.poll(async () => (await ents(page)).some((e) => e.kind === 'circle')).toBe(true);
      const circle = (await ents(page)).find((e) => e.kind === 'circle')!;
      const r0 = circle.radius!;
      const from = await planePx(page, { x: 5, y: 0 });
      const to = await planePx(page, { x: 12, y: 0 });
      await dragPx(page, from, to);
      await expect.poll(async () => (await ents(page)).find((e) => e.id === circle.id)!.radius!).toBeGreaterThan(r0 + 3);
      await page.keyboard.press('Control+z');
      await expect.poll(async () => (await ents(page)).find((e) => e.id === circle.id)!.radius!).toBeCloseTo(r0, 1);
    });

    test('a drag released outside the canvas ends there, and the shape stays where it settled', async ({ page }) => {
      await openRectangle(page);
      const before = await ents(page);
      const corner = before.find((e) => e.kind === 'point' && near(e.x!, 30) && near(e.y!, 20))!;
      const from = await planePx(page, { x: 30, y: 20 });
      const canvas = (await page.getByTestId('viewport-canvas').boundingBox())!;
      // Release over the features panel, outside the canvas.
      const outside = { x: 120, y: canvas.y + canvas.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 20, from.y + 10, { steps: 4 });
      await page.mouse.move(outside.x, outside.y, { steps: 6 });
      await page.mouse.up();
      await expect.poll(async () => (await page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot()!.pending))).toBe(0);
      const settled = (await ents(page)).find((e) => e.id === corner.id)!;
      // The release made a move: the corner is no longer where it was drawn.
      expect(Math.abs(settled.y! - 20)).toBeGreaterThan(1);
      // Moving back over the canvas must not drag it any more.
      await page.mouse.move(from.x + 60, from.y + 60, { steps: 4 });
      const after = (await ents(page)).find((e) => e.id === corner.id)!;
      expect(after.x).toBeCloseTo(settled.x!, 3);
      expect(after.y).toBeCloseTo(settled.y!, 3);
      await shot(page, '08-drag-released-outside', 'dark');
    });
  });
});

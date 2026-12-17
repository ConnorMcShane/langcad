import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * Sketch tools on the dev page (/dev/sketch.html). The page is an in-memory
 * host with no solver. Coordinates are sketch-plane millimetres on the Top
 * plane; the page reports their canvas pixels, so the mouse lands on the same
 * place the tools see.
 */

type Pt = { x: number; y: number };

interface SketchDevHook {
  view(): {
    mode: string;
    toolName: string;
    stage: string;
    hint: string;
    error: string | null;
    snapLabel: string;
    selection: string[];
    dragging: boolean;
    hud: { fields: { label: string; text: string; active: boolean; measured: number | null }[] } | null;
  } | null;
  snapshot(): {
    entities: { id: string; kind: string; start?: string; end?: string; x?: number; y?: number; construction?: boolean }[];
    constraints: { id: string; constraint: { kind: string; value?: { expr: string }; a?: { entity: string }; b?: { entity: string } } }[];
  } | null;
  planeToPixel(p: Pt): Pt | null;
  isOpen(): boolean;
  select(ids: string[]): void;
  viewport(): { target: number[]; azimuth: number; polar: number; distance: number; animating: boolean };
}

async function openDev(page: Page, theme: 'dark' | 'light' = 'dark'): Promise<void> {
  await page.addInitScript((t) => {
    if (!window.sessionStorage.getItem('sketch-e2e-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('sketch-e2e-init', '1');
    }
  }, theme);
  await page.goto('/dev/sketch.html');
  await expect(page.getByTestId('sketch-toolbar')).toBeVisible();
  // The seed above is saved at version 0 on purpose. Assert the theme it sets is applied, so the page is
  // known to read the old save rather than silently using the default.
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
  await page.waitForFunction(() => Boolean((window as unknown as { __sketchDev?: unknown }).__sketchDev));
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sketchDev: { viewport(): { animating: boolean } } }).__sketchDev.viewport())).animating).toBe(false);
}

async function pixel(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.planeToPixel(q), p);
  if (!px) throw new Error('sketch is not open');
  return px;
}

async function clickAt(page: Page, p: Pt): Promise<void> {
  const px = await pixel(page, p);
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function hoverAt(page: Page, p: Pt): Promise<void> {
  const px = await pixel(page, p);
  await page.mouse.move(px.x, px.y);
}

async function view(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.view());
}

async function snapshot(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.snapshot());
}

const SHOTS = 'test-results/sketch';

test.beforeAll(() => {
  mkdirSync(SHOTS, { recursive: true });
});

test('the sketch opens facing the plane with the sample geometry', async ({ page }) => {
  await openDev(page);
  const snap = await snapshot(page);
  expect(snap?.entities.filter((e) => e.kind === 'line')).toHaveLength(4);
  await expect(page.locator('.sk-dim')).toHaveCount(3);
  await expect(page.locator('.sk-badge')).toHaveCount(4);
});

test('a corner rectangle drawn by two clicks adds four lines and four coincident corners', async ({ page }) => {
  await openDev(page);
  const before = (await snapshot(page))!.entities.length;
  await page.keyboard.press('r');
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Corner rectangle');
  await clickAt(page, { x: -35, y: -30 });
  await hoverAt(page, { x: -10, y: -15 });
  await clickAt(page, { x: -10, y: -15 });
  const snap = (await snapshot(page))!;
  expect(snap.entities.length - before).toBe(12);
  const coincident = snap.constraints.filter((c) => c.constraint.kind === 'coincident');
  expect(coincident.length).toBeGreaterThanOrEqual(4);
  // The tool stays active for the next rectangle (chaining).
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Corner rectangle');
});

test('a rectangle sized by typed numbers records its width as a dimension', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('r');
  await clickAt(page, { x: -35, y: -30 });
  await page.keyboard.type('30');
  await page.keyboard.press('Tab');
  await page.keyboard.type('20');
  await expect.poll(async () => (await view(page))?.hud?.fields.map((f) => f.text).join(',')).toBe('30,20');
  await page.keyboard.press('Enter');
  const snap = (await snapshot(page))!;
  expect(snap.constraints.some((c) => c.constraint.kind === 'horizontalDistance' && c.constraint.value?.expr === '30 mm')).toBe(true);
  expect(snap.constraints.some((c) => c.constraint.kind === 'verticalDistance' && c.constraint.value?.expr === '20 mm')).toBe(true);
});

test('a polyline closes when its last segment ends on its first point', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('y');
  await clickAt(page, { x: -35, y: 5 });
  await clickAt(page, { x: -10, y: 5 });
  await clickAt(page, { x: -10, y: 30 });
  await clickAt(page, { x: -35, y: 30 });
  // Hover near the first point, so the endpoint snap engages, then click it.
  await hoverAt(page, { x: -35.2, y: 5.2 });
  await expect.poll(async () => (await view(page))?.snapLabel).toBe('Endpoint');
  await clickAt(page, { x: -35.2, y: 5.2 });
  const snap = (await snapshot(page))!;
  expect(snap.entities.filter((e) => e.kind === 'line').length).toBe(8);
  await expect(page.getByTestId('sketch-stage')).toHaveText('Start point');
  // Renamed from 'Polyline' to 'Closed chain' in P3-05, the name the toolbar menu gives this method.
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Closed chain');
});

test('a tangent arc starts at a line end and is tangent to the line', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('l');
  await clickAt(page, { x: -35, y: -25 });
  await clickAt(page, { x: -10, y: -25 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Select');
  await page.keyboard.press('t');
  await hoverAt(page, { x: -10, y: -25 });
  await expect.poll(async () => (await view(page))?.snapLabel).toBe('Endpoint');
  await clickAt(page, { x: -10, y: -25 });
  await hoverAt(page, { x: -4, y: -17 });
  await clickAt(page, { x: -4, y: -17 });
  const snap = (await snapshot(page))!;
  const tangent = snap.constraints.find((c) => c.constraint.kind === 'tangent');
  expect(tangent).toBeTruthy();
  expect(snap.entities.some((e) => e.kind === 'arc')).toBe(true);
});

test('snapping to a line midpoint shows the snap and places the point there', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('l');
  await clickAt(page, { x: -35, y: -35 });
  await clickAt(page, { x: -5, y: -35 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('p');
  await hoverAt(page, { x: -19.8, y: -35.3 });
  await expect.poll(async () => (await view(page))?.snapLabel).toBe('Midpoint');
  await clickAt(page, { x: -19.8, y: -35.3 });
  const snap = (await snapshot(page))!;
  const p = snap.entities.filter((e) => e.kind === 'point').at(-1)!;
  expect(p.x).toBeCloseTo(-20, 3);
  expect(p.y).toBeCloseTo(-35, 3);
  expect(snap.constraints.some((c) => c.constraint.kind === 'midpoint')).toBe(true);
});

test('Escape clears typed text, steps back, then leaves the tool', async ({ page }) => {
  await openDev(page);
  await page.keyboard.press('l');
  await clickAt(page, { x: -20, y: -30 });
  await page.keyboard.type('12');
  await expect(page.getByTestId('sketch-hud')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await view(page))?.hud?.fields[0]?.text).toBe('');
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Line');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-stage')).toHaveText('Start point');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Select');
});

test('double-clicking a dimension edits it, and an invalid value is refused', async ({ page }) => {
  await openDev(page);
  const label = page.locator('.sk-dim[data-constraint="dw"]');
  await label.dblclick();
  const input = page.getByTestId('sketch-dimension-input');
  await input.fill('-4');
  await input.press('Enter');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.fill('80');
  await input.press('Enter');
  await expect.poll(async () => (await snapshot(page))?.constraints.find((c) => c.id === 'dw')?.constraint.value?.expr).toBe('80 mm');
});

test('screenshots of the sketch in both themes', async ({ page }) => {
  await openDev(page, 'dark');
  await page.keyboard.press('r');
  await clickAt(page, { x: -35, y: -30 });
  await hoverAt(page, { x: -20, y: -10 });
  await page.screenshot({ path: `${SHOTS}/dark-drawing.png` });
  await page.getByTestId('theme-toggle').click();
  await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
  await page.getByRole('button', { name: 'Show solver colours (fixture)' }).click();
  await page.keyboard.press('Escape');
  await page.screenshot({ path: `${SHOTS}/light-fixture.png` });
});

async function cameraOf(page: Page) {
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.viewport())).animating).toBe(false);
  return page.evaluate(() => {
    const v = (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.viewport();
    return { target: v.target, azimuth: v.azimuth, polar: v.polar, distance: v.distance };
  });
}

test('the scene stays visible behind an open sketch', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-clear').click();
  await expect.poll(async () => (await snapshot(page))?.entities.length).toBe(0);
  const canvas = page.locator('.sk-dev-viewport canvas');
  const png = (await canvas.screenshot()).toString('base64');
  // Count edges: neighbouring pixels that differ strongly. A flat background has none; grid lines and axes have many.
  const differing = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const { data: d, width: w, height: h } = ctx.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x + 1 < w; x++) {
        const i = (y * w + x) * 4;
        const j = i + 4;
        if (Math.abs(d[i]! - d[j]!) + Math.abs(d[i + 1]! - d[j + 1]!) + Math.abs(d[i + 2]! - d[j + 2]!) > 30) n++;
      }
    }
    return n;
  }, png);
  expect(differing).toBeGreaterThan(300);
});

test('closing returns to the view from before the sketch, even after a plane switch during the animation', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-toggle').click();
  const before = await cameraOf(page);
  await page.getByTestId('sketch-toggle').click();
  await page.waitForTimeout(120);
  await page.getByTestId('plane-right').click();
  await cameraOf(page);
  await page.getByTestId('sketch-toggle').click();
  const after = await cameraOf(page);
  expect(after.distance).toBeCloseTo(before.distance, 3);
  expect(after.azimuth).toBeCloseTo(before.azimuth, 3);
  expect(after.polar).toBeCloseTo(before.polar, 3);
  for (let i = 0; i < 3; i++) expect(after.target[i]).toBeCloseTo(before.target[i]!, 3);
});

test('a point drag released outside the canvas ends there', async ({ page }) => {
  await openDev(page);
  const b = await pixel(page, { x: 60, y: 0 });
  await page.mouse.move(b.x, b.y);
  await page.mouse.down();
  const to = await pixel(page, { x: 66, y: 0 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  // Release on the toolbar, outside the canvas.
  await page.mouse.move(to.x, 5);
  await page.mouse.up();
  await expect.poll(async () => (await view(page))?.dragging).toBe(false);
  const released = (await snapshot(page))!.entities.find((e) => e.id === 'b') as { x: number; y: number };
  // Moving back over the canvas must not move the point: the drag has ended.
  await page.mouse.move(b.x, b.y, { steps: 3 });
  const after = (await snapshot(page))!.entities.find((e) => e.id === 'b') as { x: number; y: number };
  expect(after.x).toBeCloseTo(released.x, 6);
  expect(after.y).toBeCloseTo(released.y, 6);
  expect(released.x).toBeGreaterThan(62);
});

test('an open dimension edit keeps its typed text when the sketch changes elsewhere', async ({ page }) => {
  await openDev(page);
  await page.locator('.sk-dim[data-constraint="dw"]').dblclick();
  const input = page.getByTestId('sketch-dimension-input');
  await input.fill('75');
  await page.evaluate(() => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.select(['l1']));
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('75');
  await expect(page.getByTestId('sketch-dimension-input')).toBeFocused();
  // Exactly one element stands for the dimension while it is edited: the input, not a second label.
  await expect(page.locator('[data-testid="sketch-dimension"][data-constraint="dw"]')).toHaveCount(0);
  await input.press('Enter');
  await expect.poll(async () => (await snapshot(page))?.constraints.find((c) => c.id === 'dw')?.constraint.value?.expr).toBe('75 mm');
  // After the edit there is one label for the dimension, showing the new value.
  await expect(page.locator('[data-testid="sketch-dimension"][data-constraint="dw"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="sketch-dimension"][data-constraint="dw"]')).toHaveText('75');
});

test('every tool draws once on the Front and Right planes', async ({ page }) => {
  await openDev(page);
  await page.getByTestId('sketch-clear').click();
  const at = (x: number, y: number) => ({ x, y });
  for (const plane of ['plane-front', 'plane-right'] as const) {
    await page.getByTestId(plane).click();
    await expect.poll(async () => (await cameraOf(page)).distance).toBeGreaterThan(0);
    const start = (await snapshot(page))!.entities.length;
    // Escape in a tool steps back; a chain ends with one Escape. Escape with no tool would leave the sketch, so it is not sent here.
    const draw = async (key: string, pts: Pt[], shift = false, chained = false) => {
      if (shift) await page.keyboard.down('Shift');
      await page.keyboard.press(key);
      if (shift) await page.keyboard.up('Shift');
      for (const p of pts) await clickAt(page, p);
      if (chained) await page.keyboard.press('Escape');
    };
    await draw('p', [at(-30, -25)]);
    await draw('l', [at(-30, -20), at(-10, -20)], false, true);
    await draw('r', [at(-30, -5), at(-12, 8)]);
    await draw('c', [at(-20, 20), at(-14, 20)]);
    await draw('c', [at(0, 20), at(6, 26), at(12, 20)], true);
    await draw('a', [at(16, 20), at(24, 20), at(20, 25)]);
    await draw('a', [at(25, -28), at(31, -28), at(25, -22)], true);
    await draw('s', [at(-30, 30), at(-20, 30), at(-25, 33)]);
    await draw('g', [at(30, 12), at(34, 12)]);
    await draw('y', [at(-35, 5), at(-10, 5), at(-10, 25)], false, true);
    await draw('t', [at(-10, -20), at(-4, -12)]);
    expect((await snapshot(page))!.entities.length).toBeGreaterThan(start + 12);
    await expect(page.getByTestId('sketch-error')).toHaveCount(0);
  }
});

test('a point placed on a line stores the point-on-curve relation, and says so in the status bar', async ({ page }) => {
  // P3-12: a point on a line is a relation the schema holds, so it is stored (no longer reported as not kept).
  await openDev(page);
  await page.keyboard.press('p');
  // The sample's bottom edge runs from (0,0) to (60,0). Hover off its midpoint, so the on-curve snap wins over midpoint.
  await hoverAt(page, { x: 20, y: 0.2 });
  await expect.poll(async () => (await view(page))?.snapLabel).toBe('On curve');
  await clickAt(page, { x: 20, y: 0.2 });
  await expect.poll(async () => (await snapshot(page))?.constraints.some((c) => c.constraint.kind === 'pointOnCurve')).toBe(true);
  await expect(page.getByTestId('sketch-notice')).toHaveCount(0);
  await expect(page.getByTestId('sketch-status')).not.toContainText('Not kept');
});

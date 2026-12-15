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
    hud: { fields: { label: string; text: string; active: boolean }[] } | null;
  } | null;
  snapshot(): {
    entities: { id: string; kind: string; start?: string; end?: string; x?: number; y?: number; construction?: boolean }[];
    constraints: { id: string; constraint: { kind: string; value?: { expr: string }; a?: { entity: string }; b?: { entity: string } } }[];
  } | null;
  planeToPixel(p: Pt): Pt | null;
  isOpen(): boolean;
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
  await expect(page.getByTestId('sketch-tool-name')).toHaveText('Polyline');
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

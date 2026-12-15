// P3-02: start, draw, dimension, finish and extrude a sketch in the app, with real mouse input.
// The sketch is 60 x 40 mm with a 20 mm circle (radius 10) in the middle, extruded 10 mm: 60 x 40 x 10 - pi x 10^2 x 10.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test-results/sketch-in-app';
const HOLE_VOLUME = 60 * 40 * 10 - Math.PI * 10 * 10 * 10;

type Pt = { x: number; y: number };

interface SketchModeHook {
  state(): { phase: string; sketchId: string | null; name: string; planeLabel: string; status: string; message: string | null };
  snapshot(): { pending: number; entities: { id: string; kind: string }[]; constraints: { id: string; constraint: { kind: string; value?: { expr: string } } }[] } | null;
  planeToPixel(p: Pt): Pt | null;
}

interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
  workspace(): { mode: { kind: string } };
}

const sketchMode = (page: Page) => page.evaluate(() => (window as unknown as { __sketchMode: SketchModeHook }).__sketchMode.state());

declare global {
  interface Window {
    __sketchMode: SketchModeHook;
    __sketchStudio: StudioHook;
  }
}

async function open(page: Page, theme: 'dark' | 'light' = 'dark'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript((t) => {
    if (!window.sessionStorage.getItem('sketch-in-app-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('sketch-in-app-init', '1');
    }
  }, theme);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  mkdirSync(SHOTS, { recursive: true });
  return errors;
}

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__sketchStudio.viewport().animating)).toBe(false);
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => window.__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('start on Top, draw, dimension, finish, extrude: the volume is 60 x 40 x 10 less the hole', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await shot(page, '01-pick-plane');

  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await settle(page);
  await expect(page.getByTestId('sketch-status')).toHaveText('Fully defined');
  await shot(page, '02-sketch-started');

  // Corner rectangle from (-30,-20) to (30,20).
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await expect.poll(async () => {
    const snap = await page.evaluate(() => window.__sketchMode.snapshot());
    const kinds: Record<string, number> = {};
    for (const e of snap?.entities ?? []) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    return JSON.stringify(kinds);
  }).toBe(JSON.stringify({ point: 8, line: 4 }));
  await expect.poll(async () => (await page.evaluate(() => window.__sketchMode.snapshot()))?.pending).toBe(0);
  await shot(page, '03-rectangle');

  // Leave the rectangle tool (its fields hold the cursor's numbers, so a letter would be typed into them), then dimension.
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: -20 });
  await clickPlane(page, { x: 0, y: -30 });
  await page.keyboard.type('60');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await page.evaluate(() => window.__sketchMode.snapshot()))?.pending).toBe(0);
  await clickPlane(page, { x: 30, y: 0 });
  await clickPlane(page, { x: 42, y: 0 });
  await page.keyboard.type('40');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await page.evaluate(() => window.__sketchMode.snapshot()))?.constraints.filter((c) => c.constraint.kind.endsWith('Distance')).length).toBe(2);
  await expect.poll(async () => (await page.evaluate(() => window.__sketchMode.snapshot()))?.pending).toBe(0);
  await shot(page, '04-dimensioned');
  await page.keyboard.press('Escape');

  // A circle of radius 5 at the centre, dimensioned as a 20 mm diameter.
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 0 });
  await clickPlane(page, { x: 5, y: 0 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: 5 });
  await clickPlane(page, { x: 0, y: 12 });
  await expect(page.getByTestId('sketch-dimension-input')).toBeFocused();
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await page.evaluate(() => window.__sketchMode.snapshot()))?.constraints.find((c) => c.constraint.kind === 'diameter' || c.constraint.kind === 'radius')?.constraint).toMatchObject({ kind: 'diameter', value: { expr: '20 mm' } });
  await expect.poll(async () => (await page.evaluate(() => window.__sketchMode.snapshot()))?.pending).toBe(0);
  await shot(page, '05-circle');

  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__sketchStudio.workspace().mode.kind)).toBe('part');
  await shot(page, '06-finished');

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  // The outer rectangle is the largest region (its circle is a hole in it). Each label ends with its area in mm².
  const regions = page.locator('input[data-testid^="region-sk_"]');
  const areas = await regions.evaluateAll((els) =>
    els.map((el) => Number(((el.parentElement?.textContent ?? '').match(/([\d,.]+) mm²/)?.[1] ?? '0').replace(/,/g, ''))),
  );
  const largest = areas.indexOf(Math.max(...areas));
  expect(areas.length).toBe(2);
  await regions.nth(largest).check();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  // The hole is a tessellated circle, so its volume is within the display tolerance (0.1 %) of the exact one.
  await expect.poll(async () => Object.values(await page.evaluate(() => window.__sketchStudio.bodies())).map((b) => b.volume)).toHaveLength(1);
  const [body] = Object.values(await page.evaluate(() => window.__sketchStudio.bodies()));
  expect(Math.abs(body!.volume - HOLE_VOLUME) / HOLE_VOLUME).toBeLessThan(0.001);
  expect(body!.bounds.max[0]! - body!.bounds.min[0]!).toBeCloseTo(60, 3);
  expect(body!.bounds.max[1]! - body!.bounds.min[1]!).toBeCloseTo(40, 3);
  expect(body!.bounds.max[2]! - body!.bounds.min[2]!).toBeCloseTo(10, 3);
  await shot(page, '07-extruded');

  expect(errors).toEqual([]);
});

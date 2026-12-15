import { expect, type Locator, type Page } from '@playwright/test';

/** Shared helpers for the sketch dev page (/dev/sketch.html) tests. Not a spec file. */

export type Pt = { x: number; y: number };

export interface SketchDevHook {
  view(): {
    mode: string;
    toolName: string;
    stage: string;
    hint: string;
    error: string | null;
    notice: string | null;
    selection: string[];
    valueBox: { id: number; text: string; unit: string; what: string; error: string | null } | null;
    hud: { fields: { label: string; text: string; active: boolean; measured: number | null }[] } | null;
  } | null;
  snapshot(): {
    entities: { id: string; kind: string; start?: string; end?: string; x?: number; y?: number; construction?: boolean }[];
    constraints: { id: string; constraint: { kind: string; value?: { expr: string }; a?: { entity: string; point?: string }; b?: { entity: string; point?: string } } }[];
  } | null;
  planeToPixel(p: Pt): Pt | null;
  isOpen(): boolean;
  select(ids: string[]): void;
  viewport(): { target: number[]; azimuth: number; polar: number; distance: number; animating: boolean };
}

export const SHOTS = 'test-results/sketch';

export async function openDev(page: Page, theme: 'dark' | 'light' = 'dark', size?: { width: number; height: number }): Promise<void> {
  if (size) await page.setViewportSize(size);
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
  await settle(page);
}

/** Waits until the camera has stopped animating. */
export async function settle(page: Page): Promise<void> {
  await expect
    .poll(async () => (await page.evaluate(() => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.viewport())).animating)
    .toBe(false);
}

export async function pixel(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.planeToPixel(q), p);
  if (!px) throw new Error('sketch is not open');
  return px;
}

export async function clickAt(page: Page, p: Pt): Promise<void> {
  const px = await pixel(page, p);
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

export async function hoverAt(page: Page, p: Pt): Promise<void> {
  const px = await pixel(page, p);
  await page.mouse.move(px.x, px.y);
}

export async function view(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.view());
}

export async function snapshot(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchDev: SketchDevHook }).__sketchDev.snapshot());
}

/** The centre of a box, in window pixels. */
export async function centreOf(locator: Locator): Promise<Pt> {
  const b = await locator.boundingBox();
  if (!b) throw new Error('element has no box');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

export function distance(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function labelFor(page: Page, constraintId: string): Locator {
  return page.locator(`.sk-dim[data-constraint="${constraintId}"]`);
}

export function editorBox(page: Page): Locator {
  return page.getByTestId('sketch-dimension-editor');
}

export function valueInput(page: Page): Locator {
  return page.getByTestId('sketch-dimension-input');
}

/** Middle-button drag over the canvas: pans the view. */
export async function panBy(page: Page, dx: number, dy: number): Promise<void> {
  const canvas = page.locator('.sk-dev-viewport canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('no canvas');
  const x = box.x + box.width * 0.2;
  const y = box.y + box.height * 0.2;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await settle(page);
}

/** Wheel zoom with the pointer over the canvas centre. Negative deltaY zooms in. */
export async function zoomAt(page: Page, deltaY: number): Promise<void> {
  const canvas = page.locator('.sk-dev-viewport canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('no canvas');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, deltaY);
  await settle(page);
}

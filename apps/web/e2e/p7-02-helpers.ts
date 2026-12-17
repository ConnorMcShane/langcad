// Shared steps for the P7-02 sweep, loft and helix specs at 1280 px. Every step is a real mouse or keyboard action on the page;
// the hooks read the results (bodies and their volumes, the sketch's plane), they do not change the model.
import { expect, type ConsoleMessage, type Locator, type Page } from '@playwright/test';

export type Pt = { x: number; y: number };
export interface BodyInfo {
  volume: number;
  bounds: { min: number[]; max: number[] };
}
interface Hooks {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
  __sketchStudio: {
    viewport(): { animating: boolean };
    bodies(): Record<string, BodyInfo>;
  };
}

export const status = (page: Page) => page.getByTestId('save-status');

/** A fresh project at 1280 x 800. Errors on the page are collected and returned, so a spec can assert there are none. */
export async function openFresh(page: Page, key: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((k: string) => {
    if (!window.sessionStorage.getItem(k)) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem(k, '1');
    }
  }, key);
  await page.goto('/');
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  return errors;
}

export async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.viewport().animating)).toBe(false);
}

/** A click on the open sketch at sketch coordinates p (millimetres in the sketch's plane). */
export async function clickSketch(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hooks).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** Opens a sketch on an origin plane, from its feature-tree row (tree-plane-xy, tree-plane-xz or tree-plane-yz). */
export async function startSketchOn(page: Page, planeRow: 'tree-plane-xy' | 'tree-plane-xz' | 'tree-plane-yz'): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId(planeRow).click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
}

/** Opens a sketch on a flat face or an offset plane, taken from its feature-tree row by name. */
export async function startSketchOnRow(page: Page, row: Locator): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await row.click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
}

export async function drawLine(page: Page, a: Pt, b: Pt): Promise<void> {
  await page.keyboard.press('l');
  await clickSketch(page, a);
  await clickSketch(page, b);
  await page.keyboard.press('Escape');
}

export async function drawRect(page: Page, a: Pt, b: Pt): Promise<void> {
  await page.keyboard.press('r');
  await clickSketch(page, a);
  await clickSketch(page, b);
  await page.keyboard.press('Escape');
}

/** A circle by its centre and a point on its rim: the radius is the distance between them. */
export async function drawCircle(page: Page, centre: Pt, radius: number): Promise<void> {
  await page.keyboard.press('c');
  await clickSketch(page, centre);
  await clickSketch(page, { x: centre.x + radius, y: centre.y });
  await page.keyboard.press('Escape');
}

export async function finishSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

/** The feature-tree row of a feature, found by its name. */
export function rowNamed(page: Page, name: string): Locator {
  return page.locator('[data-testid^="feature-select-"]', { hasText: name }).first();
}

export async function bodies(page: Page): Promise<BodyInfo[]> {
  return page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies()));
}

export async function expectBodies(page: Page, count: number): Promise<void> {
  await expect.poll(async () => (await bodies(page)).length, { timeout: 15_000 }).toBe(count);
}

/** Checks a volume within a relative tolerance of an exact value (hand-derived in each spec). */
export function expectVolume(actual: number, exact: number, tolerance = 0.001): void {
  expect(Math.abs(actual - exact) / exact).toBeLessThan(tolerance);
}

/** Saves with Ctrl+S and waits for the status to say Saved. */
export async function save(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
}

/** Reloads the page and waits for the saved project to come back. */
export async function reload(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  await settle(page);
}

/** Opens a feature's dialog by double-clicking its row. */
export async function editRow(page: Page, name: string): Promise<void> {
  await rowNamed(page, name).dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
}

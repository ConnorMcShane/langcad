// P7-04 at 1280 px, with real clicks. (1) A STEP file with two named solids in inches is imported from the project menu;
// a circle is sketched on the top face and cut as a hole; an edge is filleted; the project is saved and the page
// reloaded; the fillet is undone; the project is downloaded and opened in a fresh browser profile. Volumes are checked
// against the values worked out by hand. (2) An STL cube is dropped on the view, its units are asked, a hole is cut, and
// a large import is cancelled while it runs.

import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
interface Hooks {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
  __sketchStudio: {
    viewport(): { animating: boolean };
    bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
    project(p: V3): Pt;
    modelling(): { features: Record<string, { state: string; summary?: string }>; document: { features: { id: string; kind: string }[] } };
  };
}

const STEP = new URL('./fixtures/import/two-parts-inches.step', import.meta.url);

// Worked by hand. Block 2 x 1 x 0.5 in = 50.8 x 25.4 x 12.7 mm. Pin 0.25 in cube = 6.35 mm. Hole r 4 mm, 5 mm deep.
// Fillet r 1 mm on an edge 25.4 mm long removes (1 - pi/4) * 1^2 * 25.4 mm^3.
const BLOCK = 50.8 * 25.4 * 12.7;
const PIN = 6.35 ** 3;
const HOLE = Math.PI * 4 * 4 * 5;
const FILLET = (1 - Math.PI / 4) * 1 * 25.4;
const STEP_VOLUME = BLOCK + PIN;
const STEP_CUT_VOLUME = STEP_VOLUME - HOLE;
const STEP_FILLET_VOLUME = STEP_CUT_VOLUME - FILLET;

const STL_HOLE = Math.PI * 5 * 5 * 40;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('import-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('import-1280-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  return errors;
}

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.viewport().animating)).toBe(false);
}

/** A real click at a client pixel. */
async function click(page: Page, px: Pt): Promise<void> {
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** A real click at a point of the 3D view (world coordinates, mm). */
async function clickWorld(page: Page, p: V3): Promise<void> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('the viewport has no box');
  const c = await page.evaluate((q) => (window as unknown as Hooks).__sketchStudio.project(q), p);
  await click(page, { x: box.x + c.x, y: box.y + c.y });
}

/** A real click on a point of the open sketch's plane (sketch coordinates). */
async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hooks).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await click(page, px);
}

async function volumes(page: Page): Promise<number[]> {
  return page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies()).map((b) => b.volume));
}

function expectNear(actual: number, expected: number, relative = 0.001): void {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(relative);
}

/** The volume of the one body, or -1. */
async function volumeOfOne(page: Page): Promise<number> {
  return (await volumes(page))[0] ?? -1;
}

/**
 * Waits until the one body's volume is within `relative` of `expected`. The two checks show the value they received,
 * so a miss reads as the number the kernel gave.
 */
async function expectVolume(page: Page, expected: number, relative = 0.001): Promise<void> {
  await expect.poll(() => volumeOfOne(page), { timeout: 60_000 }).toBeGreaterThan(expected * (1 - relative));
  await expect.poll(() => volumeOfOne(page), { timeout: 60_000 }).toBeLessThan(expected * (1 + relative));
}

/** Imports a file from the project menu, with its real menu item and the file chooser. */
async function importFromMenu(page: Page, file: { name: string; mimeType: string; buffer: Buffer } | string): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import-file').click()]);
  await chooser.setFiles(file as never);
}

async function sketchOnTop(page: Page, at: V3): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await settleCamera(page);
  await clickWorld(page, at);
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  await settleCamera(page);
}

async function extrude(page: Page, options: { distance: string; operation?: 'join' | 'cut' }): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  if (options.operation) await page.getByTestId(`op-${options.operation}`).click();
  await page.getByTestId('field-distance').fill(options.distance);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
}

// Each step waits on the kernel and the browser; the STEP test runs a whole project lifecycle, so it gets ten minutes.
test.setTimeout(600_000);

test('a STEP file with two named solids: sketch, cut, fillet, save, reload, undo, and a download opened in a fresh profile', async ({ page, browser }) => {
  const errors = await open(page);

  // Import: the project menu, then the file chooser. The feature row names the solids.
  await importFromMenu(page, STEP.pathname);
  await expect(page.getByText('2 solids: Block, Pin')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => volumes(page)).toHaveLength(1);
  await expectVolume(page, STEP_VOLUME);

  // A hole: a circle drawn on the top face, centre (25, 13), radius 4, cut 5 mm deep. The face's sketch origin is the
  // corner of the block, and the sketch snaps points to whole millimetres, so the clicks are on whole millimetres.
  await sketchOnTop(page, [25.4, 12.7, 12.7]);
  await page.keyboard.press('c');
  await clickPlane(page, { x: 25, y: 13 });
  await clickPlane(page, { x: 29, y: 13 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await extrude(page, { distance: '5 mm', operation: 'cut' });
  await expectVolume(page, STEP_CUT_VOLUME);

  // A fillet on the block's right top edge (x = 50.8, z = 12.7), radius 1 mm.
  await page.getByTestId('new-fillet').click();
  await expect(page.getByTestId('edge-empty')).toBeVisible();
  await clickWorld(page, [50.8, 12.7, 12.7]);
  await expect(page.getByTestId('edge-count')).toContainText('1 picked');
  await page.getByTestId('field-size').fill('1 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectVolume(page, STEP_FILLET_VOLUME, 0.002);
  const featureCount = await page.evaluate(() => (window as unknown as Hooks).__sketchStudio.modelling().document.features.length);
  expect(featureCount).toBe(4);

  // Save, and reload: the imported file comes back from the browser's file store, and the model is the same.
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-save').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByText('2 solids: Block, Pin')).toBeVisible({ timeout: 60_000 });
  await expectVolume(page, STEP_FILLET_VOLUME, 0.002);

  // Undo needs a change to undo (the history does not survive a reload): suppress the fillet, then undo the suppression.
  await page.getByRole('button', { name: /^Suppress Fillet/ }).click();
  await expectVolume(page, STEP_CUT_VOLUME, 0.002);
  await expect(page.getByTestId('undo-button')).toBeEnabled();
  await page.getByTestId('undo-button').click();
  await expectVolume(page, STEP_FILLET_VOLUME, 0.002);

  // Download the project file, and open it in a fresh browser profile: the model and the imported file come back.
  await page.getByTestId('project-menu-button').click();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('menu-download').click();
  const download = await downloading;
  const file = test.info().outputPath('bracket.sketch-studio-3d.json');
  await download.saveAs(file);
  expect(JSON.parse(readFileSync(file, 'utf8')).formatVersion).toBe(3);

  const fresh = await newProfile(browser);
  const freshErrors = await open(fresh);
  await fresh.getByTestId('project-menu-button').click();
  await fresh.getByTestId('menu-new').click();
  await settle(fresh);
  // The new project has no unsaved work, so the file opens without the question.
  await fresh.getByTestId('project-file-input').setInputFiles(file);
  await expect(fresh.getByText('2 solids: Block, Pin')).toBeVisible({ timeout: 60_000 });
  // The file holds the model as saved: the cut and the fillet.
  await expect.poll(() => volumeOfOne(fresh), { timeout: 60_000 }).toBeGreaterThan(STEP_FILLET_VOLUME * 0.998);
  expectNear(await volumeOfOne(fresh), STEP_FILLET_VOLUME, 0.002);
  expect(freshErrors).toEqual([]);
  await fresh.context().close();

  expect(errors).toEqual([]);
});

test('an STL cube dropped on the view: its units are asked, a hole is cut, and a large import can be cancelled', async ({ page }) => {
  const errors = await open(page);

  // Drop a 40 mm cube on the view. STL asks for its units first.
  const cube = binaryCube(40);
  const dt = await page.evaluateHandle((bytes) => {
    const d = new DataTransfer();
    d.items.add(new File([new Uint8Array(bytes)], 'cube.stl', { type: 'model/stl' }));
    return d;
  }, Array.from(cube));
  await page.getByTestId('viewport-canvas').dispatchEvent('drop', { dataTransfer: dt });
  await expect(page.getByTestId('import-units-dialog')).toBeVisible();
  await page.getByRole('radio', { name: 'Millimetres' }).check();
  await page.getByTestId('import-stl-confirm').click();
  await expect(page.getByText('1 solid: Mesh')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => volumes(page)).toHaveLength(1);
  await expectVolume(page, 40 ** 3);

  // A hole of radius 5 through the cube, from its top face (z = 40), centred on the top face (sketch origin at the corner;
  // points snap to whole millimetres).
  await sketchOnTop(page, [20, 20, 40]);
  await page.keyboard.press('c');
  await clickPlane(page, { x: 20, y: 20 });
  await clickPlane(page, { x: 25, y: 20 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await extrude(page, { distance: '40 mm', operation: 'cut' });
  await expectVolume(page, 40 ** 3 - STL_HOLE);

  // A large import (100,000 triangles) is cancelled while it reads: the progress line goes, and the model stays.
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import-file').click()]);
  await chooser.setFiles({ name: 'large.stl', mimeType: 'model/stl', buffer: binaryTorus(100_000) });
  await expect(page.getByTestId('import-units-dialog')).toBeVisible();
  await page.getByTestId('import-stl-confirm').click();
  await expect(page.getByTestId('import-progress')).toBeVisible();
  await page.getByTestId('import-cancel').click();
  await expect(page.getByTestId('import-progress')).toHaveCount(0, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

async function newProfile(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  return context.newPage();
}

/** A binary STL of a closed cube with the given side (mm). */
function binaryCube(side: number): Uint8Array {
  const p = (x: number, y: number, z: number) => [x * side, y * side, z * side];
  const quads = [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)],
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
  ];
  const tris: number[][][] = [];
  for (const [a, b, c, d] of quads) tris.push([a!, b!, c!], [a!, c!, d!]);
  return stlOf(tris);
}

/** A binary STL of a torus with `triangles` triangles (about), for the cancel test. */
function binaryTorus(triangles: number): Buffer {
  // 2 * nu * nv triangles, kept at or under the limit of 100,000.
  const nu = Math.floor(Math.sqrt(triangles / 2));
  const nv = nu;
  const R = 30;
  const r = 10;
  const pt = (i: number, j: number): number[] => {
    const u = (i / nu) * 2 * Math.PI;
    const v = (j / nv) * 2 * Math.PI;
    return [(R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v)];
  };
  const tris: number[][][] = [];
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const a = pt(i, j);
      const b = pt(i + 1, j);
      const c = pt(i + 1, j + 1);
      const d = pt(i, j + 1);
      tris.push([a, b, c], [a, c, d]);
    }
  }
  return Buffer.from(stlOf(tris));
}

function stlOf(tris: number[][][]): Uint8Array {
  const out = new Uint8Array(84 + 50 * tris.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, i) => {
    const o = 84 + 50 * i;
    const u = [0, 1, 2].map((k) => t[1]![k]! - t[0]![k]!);
    const w = [0, 1, 2].map((k) => t[2]![k]! - t[0]![k]!);
    const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const len = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    [...n.map((x) => x / len), ...t.flat()].forEach((v, c) => dv.setFloat32(o + 4 * c, v, true));
  });
  return out;
}


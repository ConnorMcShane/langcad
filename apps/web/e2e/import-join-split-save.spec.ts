// P7 cross features at 1280 x 800, with real clicks only: a STEP file with two named solids is imported; a pipe of radius 3
// swept along a 40 mm path on Top is joined to it; the body is split by a plane 5 mm up; the project is saved and reloaded;
// it is exported as 3MF (two objects); and the downloaded project is opened in a fresh browser profile.
//
// Hand values. The imported block is 50.8 x 25.4 x 12.7 mm with its corner at the origin (BLOCK), and the pin is a 6.35 mm
// cube (PIN). The pipe is a circle of radius 3 swept along x from 0 to 40 mm, centred on the axis: pi * 9 * 40 = 1130.97 mm3.
// Half of its section (y >= 0 and z >= 0) lies in the block, a quarter disc of area pi * 9 / 4 along 40 mm: 282.74 mm3.
// So the join adds the rest, 3/4 of the pipe: JOIN = STEP_VOLUME + 848.23 mm3. The split keeps both sides, so the two bodies
// together have the joined volume. The 3MF objects are closed and their signed volumes sum to the same value.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodies, drawCircle, drawLine, expectBodies, expectVolume, finishSketch, openFresh, reload, rowNamed, save, settle, startSketchOn } from './sweep-helpers';

type Pt = [number, number, number];

const STEP = new URL('./fixtures/import/two-parts-inches.step', import.meta.url);
const BLOCK = 50.8 * 25.4 * 12.7;
const PIN = 6.35 ** 3;
const STEP_VOLUME = BLOCK + PIN;
const PIPE = Math.PI * 9 * 40;
const JOIN_VOLUME = STEP_VOLUME + PIPE * 0.75;

// A STEP import, a sweep, a split, a save, an export and a fresh profile: several long waits.
test.setTimeout(600_000);

/** Imports a file from the project menu, with its real menu item and the file chooser. */
async function importFromMenu(page: Page, path: string): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import-file').click()]);
  await chooser.setFiles(path);
}

/** The volumes of all bodies, and their sum. */
async function totalVolume(page: Page): Promise<number> {
  return (await bodies(page)).reduce((sum, b) => sum + b.volume, 0);
}

/** Waits until the bodies' volumes add up to `expected` within `relative`. */
async function expectTotal(page: Page, expected: number, relative = 0.002): Promise<void> {
  await expect.poll(() => totalVolume(page), { timeout: 60_000 }).toBeGreaterThan(expected * (1 - relative));
  await expect.poll(() => totalVolume(page), { timeout: 60_000 }).toBeLessThan(expected * (1 + relative));
}

/** The zip's entries, inflated, read from the central directory (as in export-3mf.spec.ts). */
function unzip(bytes: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  expect(eocd).toBeGreaterThanOrEqual(0);
  const count = bytes.readUInt16LE(eocd + 10);
  let at = bytes.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  for (let e = 0; e < count; e++) {
    const csize = bytes.readUInt32LE(at + 20);
    const nameLen = bytes.readUInt16LE(at + 28);
    const extraLen = bytes.readUInt16LE(at + 30);
    const commentLen = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    files.set(name, inflateRawSync(bytes.subarray(start, start + csize)));
    at += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function objectsOf(xml: string): { positions: Pt[]; triangles: [number, number, number][] }[] {
  return xml.split('<object ').slice(1).map((part) => ({
    positions: [...part.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as Pt),
    triangles: [...part.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number]),
  }));
}

function signedVolume(positions: Pt[], triangles: [number, number, number][]): number {
  let v = 0;
  for (const [i, j, k] of triangles) {
    const [a, b, c] = [positions[i]!, positions[j]!, positions[k]!];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

test('STEP import, a pipe joined, a split, save, reload, 3MF export and a fresh profile: the volumes add up by hand', async ({ page, browser }) => {
  const errors = await openFresh(page, 'import-join-split-save');

  // Import the STEP file: one feature, one body with both solids, of the hand volume.
  await importFromMenu(page, STEP.pathname);
  await expect(page.getByText('2 solids: Block, Pin')).toBeVisible({ timeout: 60_000 });
  await expectBodies(page, 1);
  await expectTotal(page, STEP_VOLUME);
  const [imported] = await bodies(page);
  expect(imported!.bounds.min[0]).toBeCloseTo(0, 2);
  expect(imported!.bounds.min[2]).toBeCloseTo(0, 2);

  // The path: one line on Top from the origin along X, 40 mm. The profile: a circle of radius 3 on the YZ plane at the origin.
  await startSketchOn(page, 'tree-plane-xy');
  await drawLine(page, { x: 0, y: 0 }, { x: 40, y: 0 });
  await finishSketch(page);
  await startSketchOn(page, 'tree-plane-yz');
  await drawCircle(page, { x: 0, y: 0 }, 3);
  await finishSketch(page);

  // Sweep, joined to the imported body.
  await page.getByTestId('new-sweep').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await rowNamed(page, 'Sketch 1').click();
  await expect(page.getByTestId('path-curve-list').locator('li')).toHaveCount(1);
  await page.getByTestId('op-join').check();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 1);
  await expectTotal(page, JOIN_VOLUME);

  // Split by a plane 5 mm up from the origin plane: both sides are kept, and together they keep the joined volume.
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-distance').fill('5 mm');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await page.getByTestId('new-combine-menu').click();
  await page.getByTestId('new-combine-split').click();
  await expect(page.getByTestId('feature-dialog')).toHaveAttribute('data-kind', 'split');
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await expect(page.getByTestId('split-plane')).toHaveText('Cut with Plane 1');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, 2);
  await expectTotal(page, JOIN_VOLUME);
  await settleCamera(page);

  // Save and reload: both bodies and the total come back.
  await save(page);
  await reload(page);
  await expectBodies(page, 2);
  await expectTotal(page, JOIN_VOLUME);

  // Export as 3MF: two closed objects whose signed volumes add up to the same total.
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await page.getByTestId('export-format-3mf').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  expect(download.suggestedFilename().endsWith('.3mf')).toBe(true);
  const files = unzip(readFileSync((await download.path())!));
  const objects = objectsOf(files.get('3D/3dmodel.model')!.toString('utf8'));
  expect(objects.length).toBe(2);
  const sum = objects.reduce((s, o) => s + signedVolume(o.positions, o.triangles), 0);
  expectVolume(sum, JOIN_VOLUME, 0.005);
  // The export dialog stays open after its download: close it before the next menu.
  await page.getByRole('button', { name: 'Close export' }).click();
  await expect(page.getByTestId('export-dialog')).toHaveCount(0);

  // Download the project and open it in a fresh browser profile: the import, the sweep and the split come back.
  await page.getByTestId('project-menu-button').click();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('menu-download').click();
  const project = test.info().outputPath('cross.sketch-studio-3d.json');
  await (await downloading).saveAs(project);

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const fresh = await context.newPage();
  const freshErrors: string[] = [];
  fresh.on('pageerror', (err) => freshErrors.push(err.message));
  await fresh.goto('/');
  await expect(fresh.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await fresh.getByTestId('project-menu-button').click();
  await fresh.getByTestId('menu-new').click();
  await settle(fresh);
  await fresh.getByTestId('project-file-input').setInputFiles(project);
  await expect(fresh.getByText('2 solids: Block, Pin')).toBeVisible({ timeout: 60_000 });
  await expectBodies(fresh, 2);
  await expectTotal(fresh, JOIN_VOLUME);
  expect(freshErrors).toEqual([]);
  await context.close();

  expect(errors).toEqual([]);
});

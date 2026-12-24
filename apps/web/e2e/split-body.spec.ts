// P7-01 at 1280 x 800 with real mouse clicks: split, delete part, extrude up to a plane, and the 3MF export of two parts.
// The block is 60 x 60 x 10 (36000 mm3). A second body, a 20 x 20 x 10 block from x 20 to 40, is 4000 mm3.
// Split by a plane 5 mm up: two halves of 60 x 60 x 5 = 18000 mm3 each. An extrude of a 20 x 20 square up to a plane 5 mm up is
// 20 x 20 x 5 = 2000 mm3. The bodies are named as the app names them: the block is Extrude 1. The 3MF helpers (unzip, objects, volume) are the same as in export-3mf.spec.ts.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { BLOCK_VOLUME, bodyVolumes, clickPlane, makeBlock, waitIdle } from './pattern-helpers';

test.use({ viewport: { width: 1280, height: 800 } });

type Point = [number, number, number];
interface Hook {
  modelling(): {
    document: { features: { id: string; name: string; kind: string }[] };
    planes: Map<string, { origin: Point }>;
  };
}

const SECOND = 4000;
const HALF = 18000;

/** A rectangle drawn on the Top plane from p0 to p1, extruded 10 mm as a new body. */
async function makeRectBody(page: Page, p0: [number, number], p1: [number, number]): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: p0[0], y: p0[1] });
  await clickPlane(page, { x: p1[0], y: p1[1] });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

/** An offset plane from the XY plane, made with the plane dialog and OK. Returns its feature id. */
async function newPlane(page: Page, distance: string): Promise<string> {
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-distance').fill(distance);
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await waitIdle(page);
  return page.evaluate(() => {
    const m = (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling();
    return m.document.features.filter((f) => f.kind === 'referencePlane').at(-1)!.id;
  });
}

/** Opens the Split dialog from Combine's dropdown: the menu, then Split. */
async function openSplit(page: Page): Promise<void> {
  await page.getByTestId('new-combine-menu').click();
  await page.getByTestId('new-combine-split').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('feature-dialog')).toHaveAttribute('data-kind', 'split');
}

/** The body volumes, sorted, as the view shows them. */
async function expectVolumes(page: Page, expected: number[]): Promise<void> {
  const want = [...expected].sort((a, b) => a - b);
  await expect
    .poll(async () => (await bodyVolumes(page)).sort((a, b) => a - b).map((v) => Math.round(v)))
    .toEqual(want.map((v) => Math.round(v)));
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

function objectsOf(xml: string): { positions: Point[]; triangles: [number, number, number][] }[] {
  return xml.split('<object ').slice(1).map((part) => ({
    positions: [...part.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as Point),
    triangles: [...part.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number]),
  }));
}

function signedVolume(positions: Point[], triangles: [number, number, number][]): number {
  let v = 0;
  for (const [i, j, k] of triangles) {
    const [a, b, c] = [positions[i]!, positions[j]!, positions[k]!];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`page: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/GL Driver Message/.test(msg.text())) errors.push(`console: ${msg.text()}`);
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  return errors;
}

test('split: a block cut by a plane 5 mm up from the feature list makes two halves of 18000 mm3; both sides are kept', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  const plane = await newPlane(page, '5 mm');
  const z = await page.evaluate((id) => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().planes.get(id)?.origin[2], plane);
  expect(z).toBeCloseTo(5, 4);

  await openSplit(page);
  // The plane is picked in the feature list: the row of Plane 1 (the offset plane) fills the plane field.
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await expect(page.getByTestId('split-plane')).toHaveText('Cut with Plane 1');
  await expect(page.getByTestId('split-summary')).toHaveText('Cut Extrude 1 in two with Plane 1.');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectVolumes(page, [HALF, HALF]);
  expect(errors).toEqual([]);
});

test('split: keep one side and flip: only the upper half remains, under the block name; the plane misses: refused in words', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await newPlane(page, '5 mm');
  await openSplit(page);
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await page.getByTestId('split-keep-one').check();
  await page.getByTestId('field-split-flip').check();
  await expect(page.getByTestId('split-summary')).toHaveText('Keep one side of Extrude 1 with Plane 1, flipped.');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectVolumes(page, [HALF]);

  // A plane above the block misses it: the dialog says so and nothing changes.
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expectVolumes(page, [BLOCK_VOLUME]);
  await newPlane(page, '20 mm');
  await openSplit(page);
  await page.getByRole('button', { name: 'Plane 2', exact: true }).click();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('dialog-error')).toContainText('does not cut Extrude 1');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('dialog-cancel').click();
  await waitIdle(page);
  expect(errors).toEqual([]);
});

test('split: one undo step; it saves and reloads; the two halves export as 3MF, two closed objects of 18000 mm3', async ({ page }, testInfo) => {
  const errors = await open(page);
  await makeBlock(page);
  await newPlane(page, '5 mm');
  await openSplit(page);
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await page.getByTestId('dialog-ok').click();
  await waitIdle(page);
  await expectVolumes(page, [HALF, HALF]);
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expectVolumes(page, [BLOCK_VOLUME]);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  await expectVolumes(page, [HALF, HALF]);

  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expectVolumes(page, [HALF, HALF]);

  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await page.getByTestId('export-format-3mf').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  expect(download.suggestedFilename().endsWith('.3mf')).toBe(true);
  const files = unzip(readFileSync((await download.path())!));
  const xml = files.get('3D/3dmodel.model')!.toString('utf8');
  expect(xml).toContain('unit="millimeter"');
  const objects = objectsOf(xml);
  expect(objects.length).toBe(2);
  for (const o of objects) {
    const v = signedVolume(o.positions, o.triangles);
    expect(v).toBeCloseTo(HALF, 0);
  }
  await testInfo.attach('split-3mf-shown', { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('delete part: the right-click menu removes a part; suppressing the delete step brings it back; the Delete key removes a selected part', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeRectBody(page, [20, -10], [40, 10]);
  await expectVolumes(page, [BLOCK_VOLUME, SECOND]);

  // The second body is the second extrude: its row in Parts, right-clicked, offers Delete part.
  const second = await page.evaluate(() => {
    const m = (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling();
    return m.document.features.filter((f) => f.kind === 'extrude').at(-1)!.id;
  });
  await page.getByTestId(`body-row-${second}`).click({ button: 'right' });
  await page.getByTestId('part-menu-delete').click();
  await waitIdle(page);
  await expectVolumes(page, [BLOCK_VOLUME]);
  await expect(page.getByRole('button', { name: 'Delete part 1', exact: true })).toBeVisible();

  // Suppressing the delete step (Space on its row) brings the part back.
  await page.getByRole('button', { name: 'Delete part 1', exact: true }).focus();
  await page.keyboard.press(' ');
  await waitIdle(page);
  await expectVolumes(page, [BLOCK_VOLUME, SECOND]);

  // With only a part selected, the Delete key deletes it: a new delete step, the part is gone again.
  await page.getByTestId(`body-select-${second}`).click();
  await page.keyboard.press('Delete');
  await waitIdle(page);
  await expectVolumes(page, [BLOCK_VOLUME]);
  expect(errors).toEqual([]);
});

test('extrude up to a plane: a 20 x 20 square up to a plane 5 mm up is 2000 mm3; the plane is picked in the feature list', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await newPlane(page, '5 mm');
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: 20, y: -10 });
  await clickPlane(page, { x: 40, y: 10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-extent').selectOption('toFace');
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await expect(page.getByTestId('field-face-label')).toHaveText('Up to Plane 1');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectVolumes(page, [BLOCK_VOLUME, 2000]);
  expect(errors).toEqual([]);
});

test('reopen: a double-click on a split row in the feature list opens its dialog for editing', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await newPlane(page, '5 mm');
  await openSplit(page);
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await page.getByTestId('dialog-ok').click();
  await waitIdle(page);
  await page.locator('[data-testid^="feature-select-split"]').dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('feature-dialog')).toHaveAttribute('data-kind', 'split');
  await expect(page.getByTestId('split-plane')).toHaveText('Cut with Plane 1');
  await page.getByTestId('dialog-cancel').click();
  expect(errors).toEqual([]);
});

// P7-05 in real Chromium at 1280 px, with real clicks: (1) the Check for 3D printing tool finds the 0.5 mm walls of a shelled
// sample, marks them in the view, and a row moves the view to one; (2) the sample exports as GLB and as OBJ from the Export
// dialog, and each download is read back here (not by the app): triangles, volume against the shown body, names, units;
// (3) a joined L, imported from p7-05-joined-l.sketch-studio-3d.json (made by fixtures/make-joined-l.ts), is shelled on its
// top face at 1 mm, and the shell's volume is the hand value 1822.07 mm3.
import { readFileSync } from 'node:fs';
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { pressTool } from './support/tools';

test.use({ viewport: { width: 1280, height: 800 } });

type Point = [number, number, number];
interface Hook {
  modelling(): {
    status: string;
    busy: boolean;
    document: { features: { id: string; name: string; kind: string; openFaces?: unknown[] }[] };
    features: Record<string, { state: string }>;
  };
  bodies(): Record<string, { bounds: { min: Point; max: Point } | null; volume: number; faceKeys: (string | null)[] }>;
  project(p: Point): { x: number; y: number };
  viewport(): { animating: boolean; target: Point };
  printMarks(): { wall: number; hole: number; overhang: number };
}

const JOINED_L = new URL('./fixtures/p7-05-joined-l.sketch-studio-3d.json', import.meta.url);
/** The shell of the joined L at 1 mm, top face open: 600 mm2 plan, 10 mm high, inner outline 464.21 mm2 (see shell-joined.test.ts). */
const L_SHELL_1MM = 1822.069;
/** The right face of the sample block, free of the fillet on its top front edge (feature-picks.spec.ts). */
const RIGHT_FACE: Point = [40, 10, 10];
const TOP_OF_L_BLOCK_A: Point = [30, 5, 10];

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
  return errors;
}

async function loadSample(page: Page): Promise<void> {
  await page.getByTestId('sample-part').click();
  // The first build waits for the kernel's WASM to load, which takes several seconds on a cold start.
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().status)), { timeout: 60_000 }).toBe('ok');
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().busy)), { timeout: 60_000 }).toBe(false);
}

async function bodies(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies());
}

async function marks(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.printMarks());
}

async function target(page: Page): Promise<Point> {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.viewport().target);
}

async function lastFeature(page: Page) {
  const m = await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling());
  return m.document.features[m.document.features.length - 1]!;
}

async function topView(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('5');
  await page.getByTestId('fit-view').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.viewport().animating)).toBe(false);
}

/** Clicks the viewport where a world point is drawn. */
async function clickWorld(page: Page, world: Point): Promise<void> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('canvas has no box');
  const p = await page.evaluate((w) => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.project(w), world);
  await page.mouse.click(box.x + p.x, box.y + p.y);
}

async function setField(page: Page, testId: string, text: string): Promise<void> {
  const field = page.getByTestId(testId);
  await field.fill(text);
  await field.press('Tab');
}

/** Signed volume of a triangle list in the file's units cubed. */
function volumeOf(positions: number[], indices: number[]): number {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]!, indices[t + 1]!, indices[t + 2]!].map((i) => [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!]) as [Point, Point, Point];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

/** A GLB file read back from its bytes: its JSON, and each mesh's positions and indices as numbers. */
function readGlbFile(bytes: Buffer) {
  expect(bytes.readUInt32LE(0)).toBe(0x46546c67); // "glTF"
  expect(bytes.readUInt32LE(4)).toBe(2);
  expect(bytes.readUInt32LE(8)).toBe(bytes.length);
  const jsonLength = bytes.readUInt32LE(12);
  expect(bytes.readUInt32LE(16)).toBe(0x4e4f534a); // "JSON"
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as {
    asset: { version: string; generator: string };
    nodes: { name: string; mesh: number }[];
    meshes: { name: string; primitives: { attributes: { POSITION: number; NORMAL: number }; indices: number }[] }[];
    accessors: { bufferView: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[];
    bufferViews: { byteOffset: number; byteLength: number }[];
  };
  const binStart = 20 + jsonLength + 8;
  expect(bytes.readUInt32LE(20 + jsonLength + 4)).toBe(0x004e4942); // "BIN"
  const read = (accessor: number): number[] => {
    const acc = json.accessors[accessor]!;
    const view = json.bufferViews[acc.bufferView]!;
    const out: number[] = [];
    for (let i = 0; i < acc.count * (acc.type === 'VEC3' ? 3 : 1); i++) {
      const at = binStart + view.byteOffset + i * 4;
      out.push(acc.componentType === 5126 ? bytes.readFloatLE(at) : bytes.readUInt32LE(at));
    }
    return out;
  };
  const parts = json.nodes.map((node) => {
    const prim = json.meshes[node.mesh]!.primitives[0]!;
    return { name: node.name, positions: read(prim.attributes.POSITION), indices: read(prim.indices) };
  });
  return { json, parts };
}

/** An OBJ file read back from its text: its unit line, and each object's vertices and triangles. */
function readObjFile(text: string) {
  const unit = text.split('\n').find((l) => l.includes('Units:')) ?? '';
  const objects: { name: string; positions: number[]; indices: number[] }[] = [];
  const positions: number[] = [];
  let current: { name: string; positions: number[]; indices: number[]; offset: number } | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('o ')) {
      current = { name: line.slice(2).trim(), positions: [], indices: [], offset: positions.length / 3 };
      objects.push(current);
    } else if (line.startsWith('v ')) {
      const [x, y, z] = line.slice(2).split(' ').map(Number);
      positions.push(x!, y!, z!);
      current!.positions.push(x!, y!, z!);
    } else if (line.startsWith('f ')) {
      const ids = line.slice(2).split(' ').map((tok) => Number(tok.split('/')[0]) - 1 - current!.offset);
      current!.indices.push(...ids);
    }
  }
  return { unit, objects };
}

test('the check finds the 0.5 mm walls of a shelled sample, marks them in the view, and a row moves the view to one', async ({ page }, testInfo) => {
  const errors = await open(page);
  await loadSample(page);
  // The right face is shelled at 0.5 mm: every other wall of the block is then 0.5 mm thick.
  await pressTool(page, 'new-shell');
  await clickWorld(page, RIGHT_FACE);
  await expect(page.getByTestId('face-count')).toContainText('1 picked');
  await setField(page, 'field-thickness', '0.5 mm');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  const shell = await lastFeature(page);
  expect(shell.kind).toBe('shell');

  await pressTool(page, 'print-check-tool');
  await expect(page.getByTestId('print-check-panel')).toBeVisible();
  await expect(page.getByTestId('print-check-verdict').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('print-check-verdict').first()).toContainText('problem');
  const walls = page.locator('[data-testid="print-check-problem"][data-kind="wall"]');
  expect(await walls.count()).toBeGreaterThan(0);
  // The sampled wall is read from the rays that hit the far face: 0.49 mm here, within the sampling error of 0.5 mm.
  const text = await walls.first().innerText();
  const measured = Number(/Wall ([\d.]+) mm thick/.exec(text)![1]);
  expect(measured).toBeGreaterThan(0.4);
  expect(measured).toBeLessThan(0.6);
  // Every wall problem has a place, so each one is a mark in the view.
  await expect.poll(async () => (await marks(page)).wall).toBe(await walls.count());
  await page.screenshot({ path: testInfo.outputPath('print-check-walls-1280.png') });

  const before = await target(page);
  await page.getByTestId('print-check-jump').first().click();
  await expect.poll(async () => JSON.stringify(await target(page))).not.toBe(JSON.stringify(before));
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.viewport().animating)).toBe(false);
  expect(errors).toEqual([]);
});

/** How many pixels of the view have the red of a thin wall's mark, leaving out the panel. */
async function redInView(page: Page): Promise<number> {
  const view = (await page.getByTestId('viewport-canvas').boundingBox())!;
  const panel = (await page.getByTestId('print-check-panel').boundingBox())!;
  const png = (await page.screenshot({ scale: 'css' })).toString('base64');
  return page.evaluate(
    async ({ png, view, panel }) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      const inside = (b: typeof view, x: number, y: number) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
      let count = 0;
      for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
          const i = (y * image.width + x) * 4;
          const red = Math.abs(data[i]! - 0xe5) < 12 && Math.abs(data[i + 1]! - 0x48) < 12 && Math.abs(data[i + 2]! - 0x4d) < 12;
          if (red && inside(view, x, y) && !inside(panel, x, y)) count++;
        }
      }
      return count;
    },
    { png, view, panel },
  );
}

test('the marks of thin walls leave the view when the walls are mended and the part is checked again', async ({ page }) => {
  const errors = await open(page);
  await loadSample(page);
  await pressTool(page, 'new-shell');
  await clickWorld(page, RIGHT_FACE);
  await expect(page.getByTestId('face-count')).toContainText('1 picked');
  await setField(page, 'field-thickness', '0.5 mm');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await pressTool(page, 'print-check-tool');
  await expect(page.getByTestId('print-check-verdict').first()).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => redInView(page)).toBeGreaterThan(0);

  // Without the shell the block is solid again.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByTestId('print-check-stale')).toBeVisible();
  await page.getByTestId('print-check-run').click();
  await expect(page.getByTestId('print-check-stale')).toHaveCount(0);
  await expect(page.getByTestId('print-check-verdict').first()).toBeVisible({ timeout: 60_000 });
  expect((await marks(page)).wall).toBe(0);
  await expect.poll(() => redInView(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('the sample exports as GLB and as OBJ from the Export dialog; each download reads back with the shown volume, its name and its units', async ({ page }) => {
  const errors = await open(page);
  await loadSample(page);
  const shown = Object.values(await bodies(page))[0]!;
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();

  await page.getByTestId('export-format-glb').click();
  await expect(page.getByTestId('export-file-name')).toHaveText('File: Block with hole.glb');
  await expect(page.getByTestId('export-unit-note')).toContainText('metres');
  const [glbDownload] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  expect(glbDownload.suggestedFilename()).toBe('Block with hole.glb');
  const glb = readGlbFile(readFileSync((await glbDownload.path())!));
  expect(glb.json.asset.generator).toBe('LangCAD Studio');
  expect(glb.json.nodes.map((n) => n.name)).toEqual(['Block']);
  expect(glb.parts[0]!.indices.length).toBeGreaterThan(0);
  // Metres, Y up: the volume in mm3 is the metre volume times 1e9; it is the shown body's volume within 0.1%.
  const glbVolume = volumeOf(glb.parts[0]!.positions, glb.parts[0]!.indices) * 1e9;
  expect(Math.abs(glbVolume - shown.volume) / shown.volume).toBeLessThan(0.001);
  // The box is the body's box in mm: 40 mm along X, 20 mm along Y in the model, which is -Z in GLB (metres).
  const xs = glb.parts[0]!.positions.filter((_, i) => i % 3 === 0);
  const zs = glb.parts[0]!.positions.filter((_, i) => i % 3 === 2);
  expect((Math.max(...xs) - Math.min(...xs)) * 1000).toBeCloseTo(shown.bounds!.max[0] - shown.bounds!.min[0], 1);
  expect((Math.max(...zs) - Math.min(...zs)) * 1000).toBeCloseTo(shown.bounds!.max[1] - shown.bounds!.min[1], 1);

  await page.getByTestId('export-format-obj').click();
  await expect(page.getByTestId('export-file-name')).toHaveText('File: Block with hole.obj');
  await expect(page.getByTestId('export-unit-note')).toContainText('millimetres');
  const [objDownload] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  expect(objDownload.suggestedFilename()).toBe('Block with hole.obj');
  const obj = readObjFile(readFileSync((await objDownload.path())!, 'utf8'));
  expect(obj.unit).toContain('millimetres');
  expect(obj.objects.map((o) => o.name)).toEqual(['Block']);
  const objVolume = volumeOf(obj.objects[0]!.positions, obj.objects[0]!.indices);
  expect(Math.abs(objVolume - shown.volume) / shown.volume).toBeLessThan(0.001);
  expect(errors).toEqual([]);
});

test('a joined L imported from its file is shelled on its top face with real clicks at 1 mm: the shell is Built and its volume is 1822.07 mm3', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import').click()]);
  await chooser.setFiles({ name: 'p7-05-joined-l.sketch-studio-3d.json', mimeType: 'application/json', buffer: readFileSync(JOINED_L) });
  await expect.poll(async () => Object.keys(await bodies(page)).length, { timeout: 60_000 }).toBe(1);
  const l = Object.values(await bodies(page))[0]!;
  // Two blocks, 40 x 10 and 10 x 20, 10 mm high: 600 mm2 x 10 mm.
  expect(Math.abs(l.volume - 6000) / 6000).toBeLessThan(0.005);

  await topView(page);
  await pressTool(page, 'new-shell');
  await clickWorld(page, TOP_OF_L_BLOCK_A);
  await expect(page.getByTestId('face-count')).toContainText('1 picked');
  await setField(page, 'field-thickness', '1 mm');
  await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  const shell = await lastFeature(page);
  expect(shell.kind).toBe('shell');
  expect(shell.openFaces).toHaveLength(1);
  await expect
    .poll(async () => page.evaluate((id) => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().features[id]?.state, shell.id))
    .toBe('ok');
  await expect.poll(async () => Object.values(await bodies(page))[0]?.volume).toBeLessThan(l.volume - 1);
  const shelled = Object.values(await bodies(page))[0]!;
  expect(Math.abs(shelled.volume - L_SHELL_1MM) / L_SHELL_1MM).toBeLessThan(0.01);
  expect(errors).toEqual([]);
});

test('the printer is chosen from a list, its size follows, and the choice stays after a reload', async ({ page }) => {
  await page.goto('/');
  const open = () => page.getByRole('button', { name: 'Check for 3D printing' }).click();
  await open();
  const printer = page.getByTestId('print-check-printer-select');
  await expect(printer.locator('option:checked')).toHaveText('Bambu Lab A1 mini');
  await expect(page.getByTestId('print-check-filament')).toHaveValue('pla');
  await expect(page.getByTestId('print-check-printer')).toContainText('180 × 180 × 180 mm');
  await printer.selectOption({ label: 'Bambu Lab A1 or P1S' });
  await page.getByTestId('print-check-filament').selectOption('petg');
  await expect(page.getByTestId('print-check-printer')).toContainText('256 × 256 × 256 mm');
  await page.reload();
  await open();
  await expect(printer.locator('option:checked')).toHaveText('Bambu Lab A1 or P1S');
  await expect(page.getByTestId('print-check-filament')).toHaveValue('petg');
  await page.getByTestId('print-check-printer').locator('summary').click();
  await page.getByTestId('print-bed-x').fill('200');
  await expect(printer.locator('option:checked')).toHaveText('Another printer');
});

test('a table prints better upside down: the check says so, and checks it that way', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  const program = page.getByTestId('program-text');
  await program.fill(`model("Table")
leg_sketch = sketch(on: XY) { r = rect(center: (0, 0), size: (10, 10)) }
leg = extrude(leg_sketch, distance: 20 mm)
top_plane = plane(XY, offset: 20 mm)
top_sketch = sketch(on: top_plane) { r = rect(center: (0, 0), size: (40, 40)) }
top = extrude(top_sketch, distance: 5 mm, join: leg)
`);
  await program.press('ControlOrMeta+Enter');
  await expect.poll(async () => page.evaluate(() => Object.keys((window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies()).length), { timeout: 60_000 }).toBe(1);
  await page.getByTestId('program-toggle').click();
  await pressTool(page, 'print-check-tool');
  await expect(page.getByTestId('print-check-better')).toContainText('Prints better upside down: 0 mm² of overhang in place of 1500');
  await page.getByTestId('print-check-use-better').click();
  await expect(page.getByTestId('print-check-up')).toHaveValue('-z');
  await expect(page.getByTestId('print-check-clean')).toBeVisible();
  await expect(page.getByTestId('print-check-better')).toHaveCount(0);
  expect(errors).toEqual([]);
});

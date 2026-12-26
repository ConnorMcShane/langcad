// 3MF export in real Chromium at 1280 px (P2-05): the sample part is exported from the project menu's Export dialog, with
// real clicks, as 3MF at Normal and at Fine. The downloaded file is read here, not by the app: the zip is inflated, the model
// XML is read for its unit, its metadata, its object and its triangles, the surface is checked for closure, and the
// volume from the triangles is compared with the volume the viewport shows for the body.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

type Point = [number, number, number];
interface Hook {
  bodies(): Record<string, { bounds: { min: Point; max: Point } | null; volume: number | null; name?: string }>;
}

/** The zip's entries, inflated, read from the central directory. */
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
    expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
    expect(bytes.readUInt16LE(at + 10)).toBe(8); // deflate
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

/** The objects of the model: name, welded triangles and vertices, read from the XML text. */
function objectsOf(xml: string): { name: string; positions: Point[]; triangles: [number, number, number][] }[] {
  const out: { name: string; positions: Point[]; triangles: [number, number, number][] }[] = [];
  for (const part of xml.split('<object ').slice(1)) {
    const name = /name="([^"]*)"/.exec(part)![1]!.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const positions = [...part.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as Point);
    const triangles = [...part.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number]);
    out.push({ name, positions, triangles });
  }
  return out;
}

function signedVolume(positions: Point[], triangles: [number, number, number][]): number {
  let v = 0;
  for (const [i, j, k] of triangles) {
    const [a, b, c] = [positions[i]!, positions[j]!, positions[k]!];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

/** Every directed edge is paired with its reverse exactly once: the surface is closed and consistently oriented. */
function closed(triangles: [number, number, number][]): boolean {
  const uses = new Map<string, number>();
  for (const t of triangles) {
    for (let e = 0; e < 3; e++) {
      const key = `${t[e]}>${t[(e + 1) % 3]}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  for (const [key, n] of uses) {
    const [a, b] = key.split('>');
    if (n !== 1 || uses.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

/** The sample part, loaded as the export spec loads it. The page's errors are kept for the test to check at its end. */
async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/GL Driver Message/.test(msg.text())) errors.push(`console: ${msg.text()}`);
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
  await page.getByTestId('sample-part').click();
  await expect.poll(async () => Object.keys(await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies())).length, { timeout: 20_000 }).toBeGreaterThan(0);
  return errors;
}

async function openExport(page: Page): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
}

test('the sample exports as 3MF at Normal from the Export dialog: one closed object named Block, in millimetres, with the volume of the shown body', async ({ page }, testInfo) => {
  const errors = await open(page);
  const shown = await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies());
  const body = Object.values(shown)[0]!;
  await openExport(page);
  await page.getByTestId('export-format-3mf').click();
  await expect(page.getByTestId('export-file-name')).toHaveText('File: Block with hole.3mf');
  await expect(page.getByTestId('export-quality-normal')).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('export-3mf-dark.png') });

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  expect(download.suggestedFilename()).toBe('Block with hole.3mf');
  const files = unzip(readFileSync((await download.path())!));
  expect([...files.keys()].sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
  expect(files.get('[Content_Types].xml')!.toString('utf8')).toContain('application/vnd.ms-package.3dmanufacturing-3dmodel+xml');
  expect(files.get('_rels/.rels')!.toString('utf8')).toContain('Target="/3D/3dmodel.model"');
  const xml = files.get('3D/3dmodel.model')!.toString('utf8');
  expect(xml).toContain('unit="millimeter"');
  expect(xml).toContain('<metadata name="Application">LangCAD Studio</metadata>');
  const objects = objectsOf(xml);
  expect(objects.map((o) => o.name)).toEqual(['Block']);
  expect(closed(objects[0]!.triangles)).toBe(true);
  const volume = signedVolume(objects[0]!.positions, objects[0]!.triangles);
  expect(Math.abs(volume - body.volume!) / body.volume!).toBeLessThan(0.001);
  await expect(page.getByTestId('export-done')).toContainText('Downloaded Block with hole.3mf');
  expect(errors).toEqual([]);
});

test('Fine has more triangles than Normal, and matches the shown volume within 0.05%', async ({ page }) => {
  const errors = await open(page);
  const body = Object.values(await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies()))[0]!;
  await openExport(page);
  await page.getByTestId('export-format-3mf').click();
  await expect(page.getByTestId('export-quality-normal')).toBeChecked();
  const [normalDownload] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  const normal = objectsOf(unzip(readFileSync((await normalDownload.path())!)).get('3D/3dmodel.model')!.toString('utf8'))[0]!;
  await page.getByTestId('export-quality-fine').click();
  const [fineDownload] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  const [object] = objectsOf(unzip(readFileSync((await fineDownload.path())!)).get('3D/3dmodel.model')!.toString('utf8'));
  expect(closed(object!.triangles)).toBe(true);
  expect(object!.triangles.length).toBeGreaterThan(normal.triangles.length);
  expect(Math.abs(signedVolume(object!.positions, object!.triangles) - body.volume!) / body.volume!).toBeLessThan(0.0005);
  expect(errors).toEqual([]);
});

test('a design with a hinge pin and screws exports only the parts to print, laid out on the plate; both can be turned off', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('program-text').fill(readFileSync('packages/engine/examples/bolted-clamp.cad', 'utf8'));
  await page.getByTestId('program-text').press('ControlOrMeta+Enter');
  await expect(page.getByTestId('motion-bar')).toBeVisible({ timeout: 60_000 });
  const all = Object.keys(await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies())).length;
  await openExport(page);
  await page.getByTestId('export-format-3mf').click();
  const lay = page.getByTestId('export-lay');
  await expect(lay).toBeChecked();
  await expect(page.getByTestId('export-part-select')).toHaveValue('made');
  await page.screenshot({ path: testInfo.outputPath('export-laid.png') });
  const model = async (): Promise<string> => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
    return unzip(readFileSync((await download.path())!)).get('3D/3dmodel.model')!.toString('utf8');
  };
  const laid = await model();
  const made = objectsOf(laid);
  expect(made.length).toBeGreaterThan(0);
  expect(made.length).toBeLessThan(all);
  // Every part stands on the plate: its lowest corner, moved to its place, is at 0.
  const heights = [...laid.matchAll(/<item [^>]*transform="1 0 0 0 1 0 0 0 1 \S+ \S+ (\S+)"/g)].map((m) => Number(m[1]));
  expect(heights.length).toBe(made.length);
  made.forEach((o, i) => expect(Math.min(...o.positions.map((p) => p[2])) + heights[i]!).toBeCloseTo(0, 2));

  await lay.uncheck();
  await expect(page.getByTestId('export-part-select')).toHaveValue('visible');
  const drawn = await model();
  expect(objectsOf(drawn).length).toBe(all);
  expect(drawn).not.toContain('transform=');
  expect(errors).toEqual([]);
});

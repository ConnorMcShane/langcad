// INT-39: a file saved before a join merged faces opens with every feature Built, the names of later features resolved, and
// the volume the older version gave. The file is the reported one (fixtures/int39-a-old.sketch-studio-3d.json): two blocks
// joined by a Combine, sketches on their tops, an extrude join on the first block's top and on the second block's top, a
// fillet and two holes. It is checked after a reload too, and again with the block length and height changed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { parseProject, serializeProject } from '../../../packages/document/src/persistence/envelope';
import { open, SHOTS, waitIdle } from './pattern-helpers';

const FIXTURE = fileURLToPath(new URL('./fixtures/int39-a-old.sketch-studio-3d.json', import.meta.url));

interface DebugModelling {
  features: Record<string, { state: string; code?: string }>;
  status: string;
}

/** Every feature's state, and the volume of each body on screen. */
async function snapshot(page: Page): Promise<{ features: Record<string, string>; status: string; volumes: Record<string, number> }> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __sketchStudio: { modelling(): DebugModelling; bodies(): Record<string, { volume: number }> };
    };
    const m = w.__sketchStudio.modelling();
    const bodies = w.__sketchStudio.bodies();
    const features = Object.fromEntries(Object.entries(m.features).map(([id, s]) => [id, s.state === 'error' ? `error:${s.code ?? ''}` : s.state]));
    const volumes = Object.fromEntries(Object.entries(bodies).map(([id, b]) => [id, b.volume]));
    return { features, status: m.status, volumes };
  });
}

/** Waits until the feature list is settled: every feature of the file has a state, and nothing is rebuilding. */
async function settled(page: Page, count: number): Promise<void> {
  await expect.poll(async () => Object.keys((await snapshot(page)).features).length, { timeout: 60000 }).toBe(count);
  await waitIdle(page);
}

async function importFile(page: Page, path: string): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import').click()]);
  await chooser.setFiles(path);
}

/** The reported file with the two blocks made longer (30 to 45 mm along x) and taller (10 to 14 mm), with a fresh checksum. */
function changedFile(outPath: string): void {
  const text = readFileSync(FIXTURE, 'utf8');
  const { document } = parseProject(text);
  const doc = JSON.parse(JSON.stringify(document)) as typeof document & { features: Array<Record<string, any>> };
  for (const f of doc.features) {
    if (f.kind === 'sketch' && (f.id === 'sk_mxrarn9pv8gd' || f.id === 'sk_mxrarpyt23wi')) {
      f.entities = f.entities.map((e: Record<string, any>) => (e.kind === 'point' ? { ...e, x: e.x * 1.5 } : e));
    }
    if (f.kind === 'extrude' && (f.id === 'extrude_h9tr7o' || f.id === 'extrude_qyj8g0')) {
      f.extent = { ...f.extent, distance: { expr: '14 mm' } };
    }
  }
  // serializeProject writes the checksum of the changed document, so the file opens.
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, serializeProject(doc, new Date().toISOString()));
}

test('the reported file opens with every feature Built, the same volume, and after a reload', async ({ page }) => {
  const errors = await open(page);
  await importFile(page, FIXTURE);
  await settled(page, 14);
  const first = await snapshot(page);
  expect(Object.keys(first.features)).toHaveLength(14);
  expect(first.features).toEqual(Object.fromEntries(Object.keys(first.features).map((id) => [id, 'ok'])));
  // The part is one body, as the older version showed it.
  expect(Object.keys(first.volumes)).toEqual(['extrude_h9tr7o']);
  const volume = first.volumes['extrude_h9tr7o']!;
  // The older version: 35807.92 mm3 (read from the app's view of the same file).
  expect(volume).toBeCloseTo(35807.92, 0);
  await page.screenshot({ path: `${SHOTS}int39-a-opened.png` });

  await page.reload();
  await settled(page, 14);
  const again = await snapshot(page);
  expect(again.features).toEqual(first.features);
  expect(again.volumes['extrude_h9tr7o']).toBeCloseTo(volume, 3);
  expect(errors).toEqual([]);
});

test('the reported file with the block length and height changed: every feature Built, names still attached', async ({ page }) => {
  const errors = await open(page);
  const changed = join(test.info().outputDir, 'int39-a-changed.sketch-studio-3d.json');
  changedFile(changed);
  await importFile(page, changed);
  await settled(page, 14);
  const s = await snapshot(page);
  expect(s.features).toEqual(Object.fromEntries(Object.keys(s.features).map((id) => [id, 'ok'])));
  expect(Object.keys(s.volumes)).toEqual(['extrude_h9tr7o']);
  // Longer and taller blocks hold more material than the reported file.
  expect(s.volumes['extrude_h9tr7o']!).toBeGreaterThan(35807.92);
  await page.screenshot({ path: `${SHOTS}int39-a-changed.png` });
  expect(errors).toEqual([]);
});

test('a file saved by the 037ccdb build opens with every feature Built', async ({ page }) => {
  const errors = await open(page);
  const path = fileURLToPath(new URL('./fixtures/int39-037.sketch-studio-3d.json', import.meta.url));
  await importFile(page, path);
  const count = JSON.parse(readFileSync(path, 'utf8')).document.features.length as number;
  await settled(page, count);
  const s = await snapshot(page);
  expect(s.features).toEqual(Object.fromEntries(Object.keys(s.features).map((id) => [id, 'ok'])));
  expect(Object.keys(s.volumes)).toHaveLength(1);
  expect(errors).toEqual([]);
});

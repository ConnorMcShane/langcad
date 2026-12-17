// A file saved before the joined-face merge (two joined blocks, sketches on their tops, a fillet, a blind hole and a
// counterbore) opens with every feature Built, one body of 35807.92 mm3, and "Saved"; the same after a reload.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProject, serializeProject } from '../../../packages/document/src/persistence/envelope';
import { open, SHOTS, waitIdle } from './pattern-helpers';
import { expect, test, type Page } from '@playwright/test';

const FIXTURE = new URL('./fixtures/int39-older-joined-faces.sketch-studio-3d.json', import.meta.url);
const VOLUME = 35807.9229222011;

async function rows(page: Page): Promise<string[]> {
  return page.locator('li[data-testid^="feature-row-"]').evaluateAll((els) =>
    els.map((el) => `${el.querySelector('.feature-title')?.textContent ?? ''}|${el.getAttribute('data-status') ?? 'NONE'}`),
  );
}

async function bodies(page: Page): Promise<number[]> {
  return page.evaluate(() => Object.values((window as unknown as { __sketchStudio: { bodies(): Record<string, { volume: number }> } }).__sketchStudio.bodies()).map((b) => b.volume));
}

test('a file saved before the joined-face merge opens with every row Built, one body of 35807.92 mm3, Saved, the same after reload', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import').click()]);
  await chooser.setFiles({ name: 'int39-older-joined-faces.sketch-studio-3d.json', mimeType: 'application/json', buffer: readFileSync(FIXTURE) });
  await expect.poll(async () => (await bodies(page)).length).toBe(1);
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  const before = await rows(page);
  expect(before).toHaveLength(14);
  expect(before.filter((r) => !r.endsWith('|Built'))).toEqual([]);
  expect(Math.abs((await bodies(page))[0]! - VOLUME) / VOLUME).toBeLessThan(0.001);
  await page.reload();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  await expect.poll(async () => (await bodies(page)).length).toBe(1);
  expect(await rows(page)).toEqual(before);
  expect(Math.abs((await bodies(page))[0]! - VOLUME) / VOLUME).toBeLessThan(0.001);
});

// Variants and the file saved by 037ccdb (INT-39).
const REPORTED_PATH = fileURLToPath(new URL('./fixtures/int39-older-joined-faces.sketch-studio-3d.json', import.meta.url));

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
  const { document } = parseProject(readFileSync(REPORTED_PATH, 'utf8'));
  // A mutable copy: the stored document is read-only in the types, and the copy is written back as a file.
  const copy = JSON.parse(JSON.stringify(document)) as { features: Array<Record<string, any>> };
  for (const f of copy.features) {
    if (f.kind === 'sketch' && (f.id === 'sk_mxrarn9pv8gd' || f.id === 'sk_mxrarpyt23wi')) {
      f.entities = f.entities.map((e: Record<string, any>) => (e.kind === 'point' ? { ...e, x: e.x * 1.5 } : e));
    }
    if (f.kind === 'extrude' && (f.id === 'extrude_h9tr7o' || f.id === 'extrude_qyj8g0')) {
      f.extent = { ...f.extent, distance: { expr: '14 mm' } };
    }
  }
  // serializeProject writes the checksum of the changed document, so the file opens.
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, serializeProject(copy as unknown as typeof document, new Date().toISOString()));
}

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

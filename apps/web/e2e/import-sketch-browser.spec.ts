// DXF and SVG import, in a browser at 1280 px. A DXF plate and an SVG plate are each imported from the project menu with
// the real file chooser. Each becomes one ordinary sketch in the feature list, with the summary shown in the import notice.
// Both files are in packages/document/tests/fixtures/import2d.

import { expect, test, type Page } from '@playwright/test';

const DXF = new URL('../../../packages/document/tests/fixtures/import2d/plate.dxf', import.meta.url).pathname;
const SVG = new URL('../../../packages/document/tests/fixtures/import2d/plate.svg', import.meta.url).pathname;

interface Hooks {
  __sketchStudio: {
    modelling(): { document: { features: { id: string; kind: string; name?: string; entities?: unknown[]; importedFrom?: { fileName: string } }[] } };
  };
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('import-sketch-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('import-sketch-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  return errors;
}

/** Imports a file from the project menu, with its real menu item and the file chooser. */
async function importFromMenu(page: Page, path: string): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import-file').click()]);
  await chooser.setFiles(path);
}

/** The imported sketches of the document, by the file name they came from. */
async function importedSketches(page: Page): Promise<{ kind: string; fileName: string; entities: number }[]> {
  return page.evaluate(() =>
    (window as unknown as Hooks).__sketchStudio
      .modelling()
      .document.features.filter((f) => f.kind === 'sketch' && f.importedFrom)
      .map((f) => ({ kind: f.kind, fileName: f.importedFrom!.fileName, entities: f.entities?.length ?? 0 })),
  );
}

test('a DXF plate and an SVG plate each import as one ordinary sketch, with a summary of what was read', async ({ page }) => {
  const errors = await open(page);

  await importFromMenu(page, DXF);
  const notice = page.getByTestId('import-notice');
  await expect(notice).toContainText('Imported plate.dxf as a sketch:', { timeout: 30_000 });
  await expect.poll(() => importedSketches(page)).toHaveLength(1);
  const [dxf] = await importedSketches(page);
  expect(dxf).toMatchObject({ kind: 'sketch', fileName: 'plate.dxf' });
  expect(dxf!.entities).toBeGreaterThan(0);

  await importFromMenu(page, SVG);
  await expect(notice).toContainText('Imported plate.svg as a sketch:', { timeout: 30_000 });
  await expect.poll(() => importedSketches(page)).toHaveLength(2);
  const svg = (await importedSketches(page)).find((s) => s.fileName === 'plate.svg');
  expect(svg?.entities).toBeGreaterThan(0);

  await page.screenshot({ path: `${process.env.SCRATCH_DIR ?? 'test-results'}/import-sketch-1280.png` });
  expect(errors).toEqual([]);
});

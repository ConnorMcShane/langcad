// ADR-016, first slice: a model inside the IR serializer's scope (a rectangle sketch on XY, one-sided blind extrusion)
// saves with its IR text in the project file. Drawn with real clicks, then downloaded from the project menu.
import { expect, test, type Page } from '@playwright/test';

interface Hooks {
  __sketchMode: { planeToPixel(p: { x: number; y: number }): { x: number; y: number } | null };
  __sketchStudio: {
    viewport(): { animating: boolean };
    bodies(): Record<string, { volume: number }>;
  };
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('ir-sidecar-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('ir-sidecar-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

async function clickPlane(page: Page, p: { x: number; y: number }): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hooks).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

test('a rectangle extruded on XY saves a project file that carries its IR text', async ({ page }) => {
  await open(page);
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.viewport().animating)).toBe(false);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -20, y: -10 });
  await clickPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  // Save the file explicitly, as the persistence spec does. An autosave alone is not "Saved".
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });

  await page.getByTestId('project-menu-button').click();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('menu-download').click();
  const download = await downloading;
  const path = test.info().outputPath('project.sketch-studio-3d.json');
  await download.saveAs(path);

  // The untouched file opens, and its IR text matches the model it rebuilds: no warning.
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('project-file-input').setInputFiles(path);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });
  const shown = await page.getByTestId('project-notice').allTextContents();
  expect(shown.join(' | ')).toBe('');
  const { readFileSync } = await import('node:fs');
  const envelope = JSON.parse(readFileSync(path, 'utf8')) as { geometryIr?: string };
  expect(typeof envelope.geometryIr).toBe('string');
  const ir = JSON.parse(envelope.geometryIr!) as { format: string; languageVersion: number };
  expect(ir.format).toBe('cad-geometry-ir');
  expect(ir.languageVersion).toBe(1);
});

test('a project file whose IR text changes the depth opens with the IR applied, and is saved from it', async ({ page }) => {
  await open(page);
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.viewport().animating)).toBe(false);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -20, y: -10 });
  await clickPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await page.getByTestId('new-extrude').click();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });

  await page.getByTestId('project-menu-button').click();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('menu-download').click();
  const path = test.info().outputPath('tampered.sketch-studio-3d.json');
  await (await downloading).saveAs(path);
  const { readFileSync, writeFileSync } = await import('node:fs');
  const envelope = JSON.parse(readFileSync(path, 'utf8')) as { geometryIr: string };
  // Change the extrusion depth in the IR text only. The document, and so the checksum, is unchanged, so the file still opens.
  expect(envelope.geometryIr).toContain('"value":5');
  envelope.geometryIr = envelope.geometryIr.replace('"value":5', '"value":7');
  writeFileSync(path, JSON.stringify(envelope));

  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-new').click();
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('project-file-input').setInputFiles(path);
  // The IR wins: the model is rebuilt with the 7 mm depth (40 x 20 x 7 mm), and the project is saved from it.
  await expect(page.getByTestId('project-notice').getByText(/The model was updated from the IR text saved with this project, and the project was saved/)).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Object.values(await page.evaluate(() => (window as unknown as Hooks).__sketchStudio.bodies())).map((b) => Math.round(b.volume))).toEqual([5600]);
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });
});

test('undo takes the IR out of the saved file, and redo puts it back', async ({ page }) => {
  await open(page);
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.viewport().animating)).toBe(false);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -20, y: -10 });
  await clickPlane(page, { x: 20, y: 10 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

  const { readFileSync } = await import('node:fs');
  const saveAndRead = async (name: string): Promise<{ geometryIr?: string }> => {
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });
    await page.getByTestId('project-menu-button').click();
    const downloading = page.waitForEvent('download');
    await page.getByTestId('menu-download').click();
    const path = test.info().outputPath(name);
    await (await downloading).saveAs(path);
    return JSON.parse(readFileSync(path, 'utf8')) as { geometryIr?: string };
  };

  // Undo the extrusion: the model has no solid, so the saved file carries no IR text for it.
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as Hooks).__sketchStudio.bodies()).length)).toBe(0);
  const undone = await saveAndRead('undone.sketch-studio-3d.json');
  expect(undone.geometryIr).toBeUndefined();

  // Redo brings the extrusion back: the saved IR is the 5 mm model again.
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies()).map((b) => Math.round(b.volume)))).toEqual([4000]);
  const redone = await saveAndRead('redone.sketch-studio-3d.json');
  expect(typeof redone.geometryIr).toBe('string');
  expect(redone.geometryIr).toContain('"value":5');
});

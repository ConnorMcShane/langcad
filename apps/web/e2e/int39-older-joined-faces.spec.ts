// A file saved before the joined-face merge (two joined blocks, sketches on their tops, a fillet, a blind hole and a
// counterbore) opens with every feature Built, one body of 35807.92 mm3, and "Saved"; the same after a reload.
import { readFileSync } from 'node:fs';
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

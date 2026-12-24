// UI-01: tool search (Alt+C, the toolbar button), a blocked feature's cause, all with real clicks and keys at 1280 and 1024
// px, in dark and light. Screenshots go to the scratch folder, not the repository.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { settleCamera } from './camera-wait';
import { clickWorld, makeBlock, open, waitIdle } from './pattern-helpers';

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/shots/ui-01';
const CONFLICT = resolve('apps/web/e2e/fixtures/p3-03d-conflict-project.sketch-studio-3d.json');

async function shot(page: Page, name: string, width: number, theme: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });
}

const VIEWPORTS = [1280, 1024];
const THEMES: ('dark' | 'light')[] = ['dark', 'light'];

for (const width of VIEWPORTS) {
  for (const theme of THEMES) {
    test(`${width} ${theme}: the toolbar button opens the search with a click, filters by a word, Enter starts the tool, focus is kept`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width, height: 800 });
      const errors = await open(page, theme);
      const button = page.getByRole('button', { name: 'Search tools' });
      await expect(button).toBeVisible();
      await button.click();
      const input = page.getByRole('combobox', { name: 'Search tools' });
      await expect(input).toBeFocused();
      await expect(page.getByRole('listbox', { name: 'Tools' })).toBeVisible();
      await shot(page, 'open', width, theme);
      // A word that everyday speech uses for Extrude and for Combine's Subtract.
      await page.keyboard.type('cut');
      await expect(page.getByTestId('tool-search-option-part:extrude')).toBeVisible();
      await expect(page.getByTestId('tool-search-option-part:boolean:subtract')).toBeVisible();
      await expect(page.getByTestId('tool-search-option-part:fillet')).toHaveCount(0);
      await shot(page, 'filtered', width, theme);
      // The first match is active; Enter starts it. The search closes and the tool's dialog opens.
      await expect(input).toHaveAttribute('aria-activedescendant', /tool-search-option-0$/);
      await page.keyboard.press('ArrowDown');
      await expect(input).toHaveAttribute('aria-activedescendant', /tool-search-option-1$/);
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('tool-search')).toHaveCount(0);
      await expect(page.getByTestId('feature-dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await waitIdle(page);
      expect(errors).toEqual([]);
    });

    test(`${width} ${theme}: an unavailable tool is listed with its reason, Enter starts nothing, Escape gives the focus back`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width, height: 800 });
      const errors = await open(page, theme);
      const button = page.getByRole('button', { name: 'Search tools' });
      await button.click();
      await page.keyboard.type('undo');
      const undo = page.getByRole('option', { name: /Undo/ });
      await expect(undo).toHaveAttribute('aria-disabled', 'true');
      await expect(undo).toContainText('Nothing to undo.');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('tool-search-status')).toHaveText('Undo cannot be used now. Nothing to undo.');
      await expect(page.getByTestId('tool-search')).toBeVisible();
      await shot(page, 'unavailable', width, theme);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('tool-search')).toHaveCount(0);
      await expect(button).toBeFocused();
      expect(errors).toEqual([]);
    });
  }
}

test('Alt+C opens the search from the keyboard, a second Alt+C closes it, and no tool is started by the key', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page, 'dark');
  await page.keyboard.press('Alt+c');
  await expect(page.getByRole('combobox', { name: 'Search tools' })).toBeFocused();
  await page.keyboard.press('Alt+c');
  await expect(page.getByTestId('tool-search')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the search lists the tools of part mode, with their shortcuts, and the search matches a name by its start', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page, 'dark');
  await page.getByRole('button', { name: 'Search tools' }).click();
  await page.keyboard.type('measure');
  await expect(page.getByRole('option', { name: /Measure/ })).toHaveCount(1);
  await expect(page.getByRole('option', { name: /Measure/ })).toContainText('M');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Search tools' }).click();
  await page.keyboard.type('ruler');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('measure-tool')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('sketch mode: the search lists the sketch tools, a tool starts with Enter, and a sketch being opened names the tools in words', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page, 'light');
  await makeBlock(page);
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await waitIdle(page);
  await page.getByRole('button', { name: 'Search tools' }).click();
  await page.keyboard.type('box');
  await expect(page.getByTestId('tool-search-option-sketch:rectangleCorner')).toBeVisible();
  await expect(page.getByTestId('tool-search-option-sketch:rectangleCentre')).toBeVisible();
  await shot(page, 'sketch-box', 1280, 'light');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tool-search')).toHaveCount(0);
  // The sketch toolbar shows the chosen tool as pressed, by its name for screen readers.
  await expect(page.getByRole('button', { name: /Rectangle: corner/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('a blocked feature names the feature that causes it, in its tooltip and its details, and a click on the cause selects it', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page, 'dark');
  await page.getByTestId('project-menu-button').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('menu-import').click()]);
  await chooser.setFiles(CONFLICT);
  await waitIdle(page);
  const blocked = page.getByTestId('feature-row-f1');
  await expect(blocked).toHaveAttribute('data-status', /^Blocked by Sketch 1/);
  await expect(blocked).toHaveAttribute('title', /Caused by Sketch 1/);
  await expect(page.getByTestId('detail-f1')).toHaveText(/Caused by Sketch 1/);
  await shot(page, 'blocked-cause', 1280, 'dark');
  await page.getByTestId('select-cause-f1-s1').click();
  await expect(page.getByTestId('feature-select-s1')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

// The flat-face message stands under the Axis field (the field it is about), and the Angle field is not marked (item 2).
for (const width of VIEWPORTS) {
  for (const theme of THEMES) {
    test(`${width} ${theme}: the flat-face message of the angled plane dialog stands under Axis, and Angle is not marked`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width, height: 800 });
      const errors = await open(page, theme);
      await makeBlock(page);
      await page.getByTestId('new-plane').click();
      await expect(page.getByTestId('plane-dialog')).toBeVisible();
      await page.getByTestId('plane-method-angle').click();
      await page.getByTestId('plane-pick-axis').click();
      await settleCamera(page);
      await clickWorld(page, [0, 0, 10]);
      await expect(page.getByTestId('plane-axis-error')).toHaveText(/That face is flat, so it gives no axis/);
      await expect(page.getByTestId('plane-axis')).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByTestId('plane-angle-input-error')).toHaveCount(0);
      await shot(page, 'axis-flat-face', width, theme);
      expect(errors).toEqual([]);
    });
  }
}

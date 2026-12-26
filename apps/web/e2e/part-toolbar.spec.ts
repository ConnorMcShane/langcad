// The part bar: the usual tools stand on it, all others are one click away, and the user chooses which are which.
import { expect, test } from '@playwright/test';

const USUAL = ['sketch', 'plane', 'undo', 'redo', 'extrude', 'revolve', 'sweep', 'hole', 'text', 'pattern', 'mirror', 'boolean', 'standardPart', 'cable', 'place', 'joint', 'gears', 'move', 'rotate', 'fillet', 'chamfer', 'shell', 'measure', 'print-check', 'drawing', 'guide', 'export', 'more'];

test('the bar holds the usual tools, More holds the rest, and a tool can be kept on the bar or taken off it', async ({ page }) => {
  await page.goto('/');
  const bar = page.getByTestId('command-toolbar');
  const onBar = () => bar.locator('.command-bar > .command-group [data-tool-id], .command-bar > .command-more').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.toolId).sort());
  await expect(page.getByTestId('new-extrude')).toBeVisible();
  expect(await onBar()).toEqual([...USUAL].sort());

  // Every section has a name, and the whole list is inside the window.
  await page.getByTestId('toolbar-more').click();
  const more = page.getByTestId('more-tools');
  for (const name of ['Features', 'Assembly', 'Modify']) await expect(more.getByRole('group', { name, exact: true })).toBeVisible();
  const box = (await more.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1440);

  // Keys: down to the next tool, right to its pin, Escape back to the button.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('new-thread')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('pin-import')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);
  await expect(page.getByTestId('toolbar-more')).toBeFocused();

  // Take Pattern off the bar: under More it is a section with its methods. The choice is still there after a reload.
  await page.getByTestId('new-pattern').click({ button: 'right' });
  await page.getByTestId('take-off-bar').click();
  await expect(page.getByTestId('new-pattern')).toHaveCount(0);
  // Keep Thread on it.
  await page.getByTestId('toolbar-more').click();
  await page.getByTestId('new-thread').hover();
  await page.getByTestId('pin-thread').click();
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);
  const chosen = [...USUAL.filter((x) => x !== 'pattern'), 'thread'].sort();
  expect(await onBar()).toEqual(chosen);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByTestId('new-thread')).toBeVisible();
  expect(await onBar()).toEqual(chosen);

  // Back on the bar, its methods are under its arrow again.
  await page.getByTestId('toolbar-more').click();
  await more.getByRole('group', { name: 'Pattern' }).hover();
  await page.getByTestId('pin-pattern').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('new-pattern-menu').click();
  await expect(page.getByRole('menuitem', { name: 'Circular pattern' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByTestId('new-extrude').click({ button: 'right' });
  await page.getByTestId('usual-tools').click();
  expect(await onBar()).toEqual([...USUAL].sort());
});

test('on a narrow window what does not fit goes under More as well', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('drawing-tool')).toBeVisible();
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(page.getByTestId('sketch-start')).toBeVisible();
  await expect(page.getByTestId('drawing-tool')).toHaveCount(0);
  await page.getByTestId('toolbar-more').click();
  await expect(page.getByTestId('drawing-tool')).toBeVisible();
  // What is used every day stays on the bar.
  await expect(page.locator('.command-bar > .command-group').getByTestId('new-extrude')).toBeVisible();
  const box = (await page.getByTestId('more-tools').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(760);
});

test('Guide says why it is off with one part, and Export opens the export window', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('sample-part').click();
  await expect(page.getByTestId('export-tool')).toBeEnabled();
  await expect(page.getByTestId('guide-tool')).toBeDisabled();
  await page.getByTestId('export-tool').click();
  await expect(page.getByRole('dialog').filter({ hasText: '3MF' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

// The part bar: the usual tools stand on it, all others are one click away, and the user chooses which are which.
import { expect, test } from '@playwright/test';

const USUAL = ['sketch', 'plane', 'undo', 'redo', 'extrude', 'revolve', 'hole', 'standardPart', 'place', 'joint', 'fillet', 'chamfer', 'measure', 'more'];

test('the bar holds the usual tools, More holds the rest, and a tool can be kept on the bar or taken off it', async ({ page }) => {
  await page.goto('/');
  const bar = page.getByTestId('command-toolbar');
  const onBar = () => bar.locator('.command-bar > .command-group [data-tool-id], .command-bar > .command-more').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.toolId).sort());
  await expect(page.getByTestId('new-extrude')).toBeVisible();
  expect(await onBar()).toEqual([...USUAL].sort());

  // Every section has a name, and the whole list is inside the window.
  await page.getByTestId('toolbar-more').click();
  const more = page.getByTestId('more-tools');
  for (const name of ['Sweep', 'Pattern', 'Combine', 'Modify', 'Inspect']) await expect(more.getByRole('group', { name, exact: true })).toBeVisible();
  const box = (await more.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1440);

  // Keys: down to the next tool, right to its pin, Escape back to the button.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('new-loft')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('pin-sweep')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);
  await expect(page.getByTestId('toolbar-more')).toBeFocused();

  // Keep Pattern on the bar. Its methods are then under its arrow.
  await page.getByTestId('toolbar-more').click();
  await more.getByRole('group', { name: 'Pattern' }).hover();
  await page.getByTestId('pin-pattern').click();
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);
  expect(await onBar()).toEqual([...USUAL, 'pattern'].sort());
  await page.getByTestId('new-pattern-menu').click();
  await expect(page.getByRole('menuitem', { name: 'Circular pattern' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Take Revolve off it. The choice is still there after a reload.
  await page.getByTestId('new-revolve').click({ button: 'right' });
  await page.getByTestId('take-off-bar').click();
  await expect(page.getByTestId('new-revolve')).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByTestId('new-pattern')).toBeVisible();
  expect(await onBar()).toEqual([...USUAL.filter((x) => x !== 'revolve'), 'pattern'].sort());
  await page.getByTestId('toolbar-more').click();
  await expect(page.getByTestId('new-revolve')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByTestId('new-extrude').click({ button: 'right' });
  await page.getByTestId('usual-tools').click();
  expect(await onBar()).toEqual([...USUAL].sort());
});

test('on a narrow window what does not fit goes under More as well', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('toolbar-more').click();
  for (const id of ['sweep', 'pattern', 'boolean', 'rotate']) {
    await page.getByTestId('more-tools').getByTestId(`pin-${id}`).hover({ force: true });
    await page.getByTestId(`pin-${id}`).click();
  }
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('measure-tool')).toBeVisible();
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(page.getByTestId('sketch-start')).toBeVisible();
  await expect(page.getByTestId('measure-tool')).toHaveCount(0);
  await page.getByTestId('toolbar-more').click();
  await expect(page.getByTestId('measure-tool')).toBeVisible();
  const box = (await page.getByTestId('more-tools').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(760);
});

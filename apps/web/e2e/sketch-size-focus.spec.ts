// P3-09: a size placed in a sketch waits for its value, and that wait is never lost. Focus that goes nowhere comes back
// to the box. Focus the user moves on purpose (to the chat, the project name, another control) stays there, and the box
// stays open with its text. Keys reach the waiting box only from the page or the drawing. Real clicks and real keys
// throughout.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface SketchModeHook {
  snapshot(): { constraints: { id: string; constraint: { kind: string; value?: { expr: string } } }[] } | null;
  planeToPixel(p: Pt): Pt | null;
  tool(): string;
}
type HookWindow = { __sketchMode: SketchModeHook };

async function open(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('sketch-size-focus-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('sketch-size-focus-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as HookWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** Opens a sketch on the XY plane with a 60 x 40 rectangle drawn, then starts a size on its bottom edge: the box waits. */
async function sizeWaiting(page: Page, opensPage = true): Promise<void> {
  if (opensPage) await open(page);
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await page.getByTestId('sketch-start').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot() !== null)).toBe(true);
  // The camera turns to the plane first; the presses below wait for it to end.
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: -20 });
  await clickPlane(page, { x: 0, y: -30 });
  await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
}

/** The stored expressions of the sizes (distances, radii, diameters, angles), in order. */
async function sizes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const s = (window as unknown as HookWindow).__sketchMode.snapshot();
    return (s?.constraints ?? [])
      .filter((c) => /Distance|radius|diameter|angle/.test(c.constraint.kind))
      .map((c) => c.constraint.value?.expr ?? '');
  });
}

/** Clicks back into the waiting box, selects its text and types the value. */
async function typeValueInBox(page: Page, value: string): Promise<void> {
  const box = page.getByTestId('sketch-dimension-input');
  await expect(box).toBeVisible();
  await box.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
}

test.describe('a waiting size keeps its keys and its text', () => {
  test('typing in the chat while a size waits goes to the chat; the box returns to the size', async ({ page }) => {
    test.setTimeout(120000);
    await open(page);
    await page.getByRole('tab', { name: 'Assistant' }).click();
    await expect(page.getByTestId('composer-input')).toBeVisible();
    await sizeWaiting(page, false);
    const chat = page.getByTestId('composer-input');
    await chat.click();
    await chat.fill('');
    await page.keyboard.type('60');
    await expect(chat).toHaveValue('60');
    expect(await sizes(page)).toEqual([]);
    await typeValueInBox(page, '60');
    await expect.poll(() => sizes(page)).toEqual(['60 mm']);
  });

  test('typing the project name while a size waits renames the project; the size is not made', async ({ page }) => {
    test.setTimeout(120000);
    await sizeWaiting(page);
    const name = page.getByTestId('project-name');
    await name.click();
    await page.keyboard.press('End');
    await page.keyboard.type('60');
    await expect(name).toHaveValue(/60$/);
    expect(await sizes(page)).toEqual([]);
    await typeValueInBox(page, '60');
    await expect.poll(() => sizes(page)).toEqual(['60 mm']);
  });

  test('Tab while a size waits moves focus on; the next typing goes there and the size is not made', async ({ page }) => {
    test.setTimeout(120000);
    await sizeWaiting(page);
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-testid') ?? '')).not.toBe('sketch-dimension-input');
    await page.keyboard.type('60');
    expect(await sizes(page)).toEqual([]);
    await expect(page.getByTestId('sketch-dimension-input')).toBeVisible();
    await typeValueInBox(page, '60');
    await expect.poll(() => sizes(page)).toEqual(['60 mm']);
  });

  test('Escape cancels a waiting size; no size is made and the box is gone', async ({ page }) => {
    test.setTimeout(120000);
    await sizeWaiting(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sketch-dimension-input')).toHaveCount(0);
    expect(await sizes(page)).toEqual([]);
  });

  test('choosing the line tool while a size waits closes the box; no size is made', async ({ page }) => {
    test.setTimeout(120000);
    await sizeWaiting(page);
    await page.getByTestId('sketch-group-line-main').click();
    await expect(page.getByTestId('sketch-dimension-input')).toHaveCount(0);
    expect(await sizes(page)).toEqual([]);
  });

  test('Finish while a size waits closes the box and leaves no size', async ({ page }) => {
    test.setTimeout(120000);
    await sizeWaiting(page);
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-dimension-input')).toHaveCount(0);
    expect(await sizes(page)).toEqual([]);
  });
});

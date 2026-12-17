// Automatic constraint suggestions at 1280 x 800, with real clicks and keys (P3-12). The pointer names what it nearly meets
// ("Alignment: Horizontal"), and the click adds it. Holding Ctrl draws without relations. The relations are read from
// the sketch while it is open, and from the document after Finish, after a save and a reload.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface SketchModeHook {
  planeToPixel(p: Pt): Pt | null;
  snapshot(): { constraints: { id: string; constraint: { kind: string } }[]; entities: { kind: string }[] };
}
interface StudioHook {
  modelling(): {
    busy: boolean;
    document: { features: { id: string; kind: string; constraints?: { constraint: { kind: string } }[] }[] };
  };
}
interface LocalWindow {
  __sketchMode: SketchModeHook;
  __sketchStudio: StudioHook;
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('suggest-1280-init')) {
      window.localStorage.clear();
      window.sessionStorage.setItem('suggest-1280-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

/** A click on a point of the sketch plane, by the plane's own projection. */
async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** Moves the pointer over a point of the sketch plane, without clicking. */
async function movePlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
}

/** The constraint kinds of the sketch as it is open. */
async function sketchKinds(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.snapshot().constraints.map((c) => c.constraint.kind));
}

/** The constraint kinds stored in the document's sketch feature. */
async function storedKinds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const doc = (window as unknown as LocalWindow).__sketchStudio.modelling().document;
    const sketch = doc.features.find((f) => f.kind === 'sketch');
    return (sketch?.constraints ?? []).map((c) => c.constraint.kind);
  });
}

async function waitIdle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.modelling().busy)).toBe(false);
}

test.describe('automatic suggestions at 1280 px', () => {
  test('the pointer names a horizontal and a vertical side as it nearly meets them; the clicks add both, and they are kept after a save and reload', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sketch-start').click();
    await page.getByTestId('tree-plane-xy').click();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settleCamera(page);
    await page.keyboard.press('l');

    await clickPlane(page, { x: -20, y: -10 });
    // The pointer nearly lies level with the first point: the snap says so, at the pointer.
    await movePlane(page, { x: 20, y: -10.1 });
    await expect(page.getByTestId('sketch-snap-label')).toContainText('Horizontal');
    await clickPlane(page, { x: 20, y: -10.1 });
    // Straight up from the second point: vertical.
    await movePlane(page, { x: 20.1, y: 10 });
    await expect(page.getByTestId('sketch-snap-label')).toContainText('Vertical');
    await clickPlane(page, { x: 20.1, y: 10 });
    await page.keyboard.press('Escape');

    expect(await sketchKinds(page)).toEqual(expect.arrayContaining(['horizontal', 'vertical']));
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    await waitIdle(page);
    expect(await storedKinds(page)).toEqual(expect.arrayContaining(['horizontal', 'vertical']));

    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
    await page.reload();
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
    await expect.poll(() => storedKinds(page), { timeout: 15_000 }).toEqual(expect.arrayContaining(['horizontal', 'vertical']));
    expect(errors).toEqual([]);
  });

  test('holding Ctrl draws without relations: the label says so, and the line gets no horizontal relation', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sketch-start').click();
    await page.getByTestId('tree-plane-xy').click();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settleCamera(page);
    await page.keyboard.press('l');

    await clickPlane(page, { x: -20, y: -10 });
    await page.keyboard.down('Control');
    try {
      await movePlane(page, { x: 20, y: -10.1 });
      await expect(page.getByTestId('sketch-snap-label')).toContainText('No relations');
      await clickPlane(page, { x: 20, y: -10.1 });
    } finally {
      await page.keyboard.up('Control');
    }
    await page.keyboard.press('Escape');

    expect(await sketchKinds(page)).not.toContain('horizontal');
    expect(errors).toEqual([]);
  });
});

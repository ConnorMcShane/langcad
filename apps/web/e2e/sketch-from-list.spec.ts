// Sketching from the feature list: a plane picked in the list starts a sketch, Finish keeps the sketch selected so that
// Extrude starts with it, and Edit on its row reopens it in sketch mode. Real clicks throughout.
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
interface SketchModeHook {
  planeToPixel(p: Pt): Pt | null;
}
interface StudioHook {
  viewport(): { animating: boolean };
  workspace(): { mode: { kind: string } };
}
/** The dev hooks, typed here: a global Window declaration would clash with the other sketch specs. */
type Hooks = { __sketchMode: SketchModeHook; __sketchStudio: StudioHook };

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('sketch-from-list-init')) {
      window.localStorage.clear();
      window.sessionStorage.setItem('sketch-from-list-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.viewport().animating)).toBe(false);
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as Hooks).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

test('a plane picked in the feature list starts the sketch, and Cancel leaves nothing', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');

  await page.getByTestId('tree-plane-xz').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Front');
  await settle(page);

  await page.getByTestId('sketch-cancel').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await expect(page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Finish keeps the new sketch selected, so Extrude starts with it; Edit reopens the sketch', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);

  // A 60 x 40 mm rectangle with a real click on each corner.
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.workspace().mode.kind)).toBe('part');

  const row = page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' });
  await expect(row).toHaveAttribute('aria-pressed', 'true');

  // Extrude starts with that sketch: its outer region is already the profile.
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.locator('input[data-testid^="region-sk_"]:checked')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

  // Double-click on the sketch row reopens it in sketch mode, on its plane.
  await row.dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Top');
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.workspace().mode.kind)).toBe('sketch');
  await page.getByTestId('sketch-cancel').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  expect(errors).toEqual([]);
});

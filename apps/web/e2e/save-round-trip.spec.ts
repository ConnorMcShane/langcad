// P2-03 with P3-08: a plate with a hole is drawn, extruded and saved, then the page is reloaded and the solid, the sketch
// row, its eye and its regions are back. A new project then shows none of the old project's regions, highlight or values.
import { expect, test, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
interface Hooks {
  __sketchMode: { planeToPixel(p: Pt): Pt | null };
  __sketchStudio: {
    viewport(): { animating: boolean };
    bodies(): Record<string, { volume: number }>;
    workspace(): { featureSelection: string | null; selection: unknown[]; hover: unknown };
    modelling(): { document: { features: { kind: string }[] } };
  };
  __finishedSketches: { count(): number; shown(): string[]; selected(): string | null };
}
const hooks = (page: Page) => page.evaluate(() => window as unknown as Hooks);
const status = (page: Page) => page.getByTestId('save-status');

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

test('a saved plate comes back after a reload, and a new project shows none of it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/');
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });

  // Draw the plate: a 60 x 40 rectangle with an r 5 hole, on Top, then extrude it 10 mm.
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 0 });
  await clickPlane(page, { x: 5, y: 0 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as Hooks).__sketchStudio.bodies()).length)).toBe(1);
  const volume = await page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies())[0]!.volume);
  const exact = (60 * 40 - Math.PI * 25) * 10;
  expect(Math.abs(volume - exact) / exact).toBeLessThan(0.001);

  // Save, reload: the solid, the sketch row with its eye, and the sketch's regions come back.
  await page.keyboard.press('Control+s');
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as Hooks).__sketchStudio.bodies()).length)).toBe(1);
  const back = await page.evaluate(() => Object.values((window as unknown as Hooks).__sketchStudio.bodies())[0]!.volume);
  expect(Math.abs(back - exact) / exact).toBeLessThan(0.001);
  const row = page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' });
  await expect(row).toHaveCount(1);
  await expect(page.locator('[data-testid^="sketch-visible-"]')).toHaveCount(1);
  // The sketch is used by the extrude, so it is not drawn; its regions are still there for the extrude's dialog.
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.locator('input[data-testid^="region-sk_"]')).toHaveCount(2);
  // A new extrude on this sketch starts with its outer region, as before the reload.
  await expect(page.locator('input[data-testid^="region-sk_"]:checked')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

  // A new project: no features, no bodies, no sketch regions, no highlight or selection from the old one.
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('save-status')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__sketchStudio.modelling().document.features.length)).toBe(0);
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as Hooks).__sketchStudio.bodies()).length)).toBe(0);
  await expect(page.locator('[data-testid^="feature-select-"]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__finishedSketches.count())).toBe(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).__finishedSketches.selected())).toBeNull();
  const ws = await page.evaluate(() => {
    const w = (window as unknown as Hooks).__sketchStudio.workspace();
    return { featureSelection: w.featureSelection, hover: w.hover, selection: w.selection.length };
  });
  expect(ws).toEqual({ featureSelection: null, hover: null, selection: 0 });
  expect(errors).toEqual([]);
});

test('after reload, Keep the saved version shows the saved parameter value in its box', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/');
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });

  await page.getByTestId('param-add-toggle').click();
  await page.getByTestId('param-new-name').fill('wall');
  await page.getByTestId('param-new-expr').fill('2 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-expr-wall')).toHaveValue('2 mm');
  await page.keyboard.press('Control+s');
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });

  // An edit that is not saved: the journal keeps it as an unsaved copy.
  await page.getByTestId('param-expr-wall').fill('5 mm');
  await page.getByTestId('param-expr-wall').press('Enter');
  await expect(page.getByTestId('param-value-wall')).toContainText('5');
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();

  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-copies').click();
  await expect(page.getByTestId('recovery-dialog')).toBeVisible();
  await page.getByTestId('copy-keep-saved').click();
  await expect(page.getByTestId('recovery-dialog')).toHaveCount(0);
  await expect(page.getByTestId('param-expr-wall')).toHaveValue('2 mm');
});

for (const width of [1440, 1280, 1024]) {
  test(`the save status reads in full at ${width} px, and the project name and tools stay on screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('project-name')).toBeVisible();
    await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
    // An open sketch with work in it: saving says the sketch is not in the file.
    await page.getByTestId('sketch-start').click();
    await page.getByTestId('tree-plane-xy').click();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settle(page);
    await page.keyboard.press('r');
    await clickPlane(page, { x: -30, y: -20 });
    await clickPlane(page, { x: 30, y: 20 });
    await page.keyboard.press('Control+s');
    await expect(status(page)).toHaveText('Saved, except the open sketch');
    await page.screenshot({ path: `/private/tmp/claude-501/s/468759476169/scratchpad/p308/save-status-${width}.png` });

    const inside = async (id: string) => {
      const box = await page.getByTestId(id).boundingBox();
      const vp = page.viewportSize()!;
      return !!box && box.x >= 0 && box.x + box.width <= vp.width && box.height > 0;
    };
    expect(await inside('project-name')).toBe(true);
    expect(await inside('save-status')).toBe(true);
    expect(await inside('sketch-finish')).toBe(true);
    const statusBox = await status(page).boundingBox();
    const nameBox = await page.getByTestId('project-name').boundingBox();
    // The status must not sit over the project name.
    expect(statusBox!.x >= nameBox!.x + nameBox!.width || statusBox!.x + statusBox!.width <= nameBox!.x).toBe(true);
    // The status text is not clipped: its scroll width fits its box.
    const clipped = await status(page).evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(clipped).toBe(false);
  });
}

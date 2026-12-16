// POL-01 at 1280 px, with real clicks in the real app. One test per fault, in the order they were fixed.

import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

type Pt = { x: number; y: number };
interface LocalWindow {
  __sketchMode: {
    planeToPixel(p: Pt): Pt | null;
    snapshot(): { entities: { kind: string; x?: number; y?: number }[] } | null;
  };
  __sketchStudio: { viewport(): { animating: boolean }; project(p: [number, number, number]): Pt };
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('pol-01-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('pol-01-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function addParameter(page: Page, name: string, expr: string): Promise<void> {
  if (!(await page.getByTestId('param-new-name').isVisible())) await page.getByRole('button', { name: 'Add a parameter' }).click();
  await page.getByTestId('param-new-name').fill(name);
  await page.getByTestId('param-new-expr').fill(expr);
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId(`param-row-${name}`)).toBeVisible();
}

/** The sketch's width: the span of its points in the sketch plane. */
async function sketchWidth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const pts = ((window as unknown as LocalWindow).__sketchMode.snapshot()?.entities ?? []).filter(
      (e) => e.kind === 'point' && e.x !== undefined,
    );
    const xs = pts.map((e) => e.x!);
    return xs.length === 0 ? -1 : Math.max(...xs) - Math.min(...xs);
  });
}

test.describe('a parameter while a sketch is open', () => {
  test('a parameter changes and a new one is added while a sketch is open; the size in the sketch follows', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await addParameter(page, 'width', '60 mm');

    // A 60 x 40 rectangle on Top, its bottom edge sized by the name "width". The sketch stays open.
    await page.getByTestId('sketch-start').click();
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settleCamera(page);
    await page.keyboard.press('r');
    await clickPlane(page, { x: -30, y: -20 });
    await clickPlane(page, { x: 30, y: 20 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('d');
    await clickPlane(page, { x: 0, y: -20 });
    await clickPlane(page, { x: 0, y: -30 });
    await page.keyboard.type('width');
    await page.keyboard.press('Enter');
    await expect.poll(() => sketchWidth(page)).toBeCloseTo(60, 1);

    // The parameter changes in the panel while the sketch is open: no refusal, and the sketch's width follows.
    const field = page.getByTestId('param-expr-width');
    await field.fill('80 mm');
    await field.press('Enter');
    await expect.poll(() => sketchWidth(page)).toBeCloseTo(80, 1);
    await expect(page.getByText('Finish or cancel', { exact: false })).toHaveCount(0);

    // A new parameter is added while the sketch is open.
    await page.getByRole('button', { name: 'Add a parameter' }).click();
    await addParameter(page, 'depth', '5 mm');
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await expect(page.getByText('Finish or cancel', { exact: false })).toHaveCount(0);
    await expect.poll(() => sketchWidth(page)).toBeCloseTo(80, 1);
  });
});

test.describe('an extrude from a sketch on a face', () => {
  test('joins the face body by default, and reversing its direction makes it a Cut', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);

    // A 60 x 40 block: a rectangle on Top, extruded 10 mm as a new body.
    await page.getByTestId('sketch-start').click();
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settleCamera(page);
    await page.keyboard.press('r');
    await clickPlane(page, { x: -30, y: -20 });
    await clickPlane(page, { x: 30, y: 20 });
    await page.keyboard.press('Escape');
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    await page.getByTestId('new-extrude').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await page.getByTestId('field-distance').fill('10 mm');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

    // A circle on the block's top face: Sketch, then a real click on the top face in the 3D view.
    await page.getByTestId('sketch-start').click();
    await settleCamera(page);
    const box = await page.getByTestId('viewport-canvas').boundingBox();
    const top = await page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.project([-20, 10, 10]));
    await page.mouse.move(box!.x + top.x, box!.y + top.y);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.getByTestId('sketch-box')).toBeVisible();
    await settleCamera(page);
    await page.keyboard.press('c');
    await clickPlane(page, { x: 0, y: 0 });
    await clickPlane(page, { x: 8, y: 0 });
    await page.keyboard.press('Escape');
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);

    // The extrude of that circle starts as a Join on the block, pointing out of the solid.
    await page.getByTestId('new-extrude').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await expect(page.getByTestId('op-join')).toBeChecked();
    await expect(page.getByTestId('field-target')).not.toHaveValue('');
    await expect(page.getByTestId('field-flip')).not.toBeChecked();

    // Reverse direction into the body: the operation becomes a Cut. Reversing back returns it to a Join.
    await page.getByTestId('field-flip').check();
    await expect(page.getByTestId('op-cut')).toBeChecked();
    await page.getByTestId('field-flip').uncheck();
    await expect(page.getByTestId('op-join')).toBeChecked();
    await page.getByTestId('dialog-cancel').click();
  });
});

test.describe('the Unsaved copies dialog after a save and a reload', () => {
  test('a reload after a later save does not ask about an unsaved copy that is older than the saved file', async ({ page }) => {
    test.setTimeout(240_000);
    page.on('dialog', (d) => void d.accept());
    // Session A: the file is saved at 16:25:00; an edit made at 16:25:10 is autosaved but not saved, and the tab closes.
    await page.clock.setFixedTime(new Date('2026-12-16T16:25:00'));
    await open(page);
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
    await addParameter(page, 'wall', '2 mm');
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
    await page.clock.setFixedTime(new Date('2026-12-16T16:25:10'));
    await addParameter(page, 'depth', '4 mm');
    await page.waitForTimeout(4000);
    await page.close();

    // Session B (16:41): the copy is newer than the file, so it is offered. Decide later, change the part and save at 16:41. The copy is now older than the saved file.
    const second = await page.context().newPage();
    second.on('dialog', (d) => void d.accept());
    await second.setViewportSize({ width: 1280, height: 800 });
    await second.clock.setFixedTime(new Date('2026-12-16T16:41:00'));
    await second.goto('/');
    await expect(second.getByTestId('project-name')).toBeVisible();
    await expect(second.getByTestId('recovery-dialog')).toBeVisible();
    await second.getByTestId('copy-decide-later').click();
    await expect(second.getByTestId('recovery-dialog')).toHaveCount(0);
    await addParameter(second, 'height', '3 mm');
    await second.keyboard.press('Control+s');
    await expect(second.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });

    // Reload: nothing is newer than the file saved at 16:41, so the dialog must stay closed.
    await second.reload();
    await expect(second.getByTestId('project-name')).toBeVisible();
    await expect(second.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
    await second.waitForTimeout(1000);
    await expect(second.getByTestId('recovery-dialog')).toHaveCount(0);
  });
});

test.describe('the left panel does not scroll sideways', () => {
  for (const width of [1280, 1024]) {
    test(`at ${width} px, after the Edit button of a long-named feature is scrolled into view, the panel stays at x = 0 and the labels stay in view`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript(() => {
        if (!window.sessionStorage.getItem('pol-01-panel-init')) {
          window.localStorage.clear();
          window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
          window.sessionStorage.setItem('pol-01-panel-init', '1');
        }
      });
      await page.goto('/');
      await expect(page.getByTestId('sketch-start')).toBeEnabled();

      // A block with a long name, so its row is as wide as a long name makes it.
      await page.getByTestId('sketch-start').click();
      await page.locator('[data-reference-id="plane-xy"]').first().click();
      await expect(page.getByTestId('sketch-box')).toBeVisible();
      await settleCamera(page);
      await page.keyboard.press('r');
      await clickPlane(page, { x: -30, y: -20 });
      await clickPlane(page, { x: 30, y: 20 });
      await page.keyboard.press('Escape');
      await page.getByTestId('sketch-finish').click();
      await expect(page.getByTestId('sketch-box')).toHaveCount(0);
      await page.getByTestId('new-extrude').click();
      await expect(page.getByTestId('feature-dialog')).toBeVisible();
      await page.getByTestId('dialog-name').fill('Bracket for the rear mounting face of the housing');
      await page.getByTestId('field-distance').fill('10 mm');
      await page.getByTestId('dialog-ok').click();
      await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

      // The Edit button of the row is brought into view (keyboard focus scrolls it in).
      const edit = page.locator('[data-testid^="edit-"]').first();
      await edit.focus();
      await page.waitForTimeout(300);

      const panel = await page.locator('.panel-left .panel-body').first().evaluate((el) => {
        const body = el as HTMLElement;
        const labels = body.querySelector('.section-title') as HTMLElement | null;
        const left = body.getBoundingClientRect().left;
        return {
          scrollLeft: body.scrollLeft,
          overflowsX: body.scrollWidth > body.clientWidth + 1,
          titleLeft: labels ? labels.getBoundingClientRect().left - left : 0,
        };
      });
      expect(panel.scrollLeft).toBe(0);
      expect(panel.overflowsX).toBe(false);
      expect(panel.titleLeft).toBeGreaterThanOrEqual(0);
      await page.screenshot({ path: `test-results/pol-01-panel-${width}.png` });
    });
  }
});

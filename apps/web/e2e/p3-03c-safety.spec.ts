// P3-03c, edits with a sketch in the part, in the real app at 1280 px with the real solver. A named size (gap) is changed with
// the sketch closed: (a) the tab is closed at once after the change, and the edit is offered back on reopening; (b) several
// edits in a row all apply, in order, and each undoes on its own.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
interface Snap {
  entities: { id: string; kind: string; x?: number; y?: number; start?: string; end?: string; center?: string }[];
  constraints: { id: string; constraint: { kind: string; value?: { expr: string } } }[];
}
type HookWindow = {
  __sketchMode: { snapshot(): Snap | null; planeToPixel(p: Pt): Pt | null };
  __sketchStudio: { viewport(): { animating: boolean }; bodies(): Record<string, { volume: number }> };
};

const TOL = 0.01;

test.use({ viewport: { width: 1280, height: 800 } });

async function open(page: Page, key: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript((k: string) => {
    if (!window.sessionStorage.getItem(k)) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem(k, '1');
    }
  }, key);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchStudio.viewport().animating)).toBe(false);
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as HookWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function live(page: Page): Promise<Snap | null> {
  return page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot());
}

function pointOf(snap: Snap, id: string): Pt {
  const p = snap.entities.find((e) => e.id === id)!;
  return { x: p.x!, y: p.y! };
}

/** The hole's distance from the plate's left side, read from the sketch the app holds (opened, read, closed with Cancel). */
async function holeFromLeft(page: Page): Promise<number> {
  await page.locator('[data-testid^="feature-select-"]', { hasText: 'Sketch 1' }).dblclick();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(async () => (await live(page))?.entities.some((e) => e.kind === 'circle') ?? false).toBe(true);
  const snap = (await live(page))!;
  const left = snap.entities.find((e) => e.kind === 'line' && Math.abs(pointOf(snap, e.start!).x - -30) < 0.5 && Math.abs(pointOf(snap, e.end!).x - -30) < 0.5)!;
  const hole = snap.entities.find((e) => e.kind === 'circle')!;
  const d = pointOf(snap, hole.center!).x - pointOf(snap, left.start!).x;
  await page.getByTestId('sketch-cancel').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await settle(page);
  return Math.round(d * 1000) / 1000;
}

/** A plate 60 x 48 with a circle (r 5) whose distance to the left side is the parameter gap, extruded 10 mm. gap = 12 mm. */
async function buildPlate(page: Page): Promise<void> {
  if (!(await page.getByTestId('param-new-name').isVisible())) await page.getByRole('button', { name: 'Add a parameter' }).click();
  await page.getByTestId('param-new-name').fill('gap');
  await page.getByTestId('param-new-expr').fill('12 mm');
  await page.getByTestId('param-add').click();
  await expect(page.getByTestId('param-row-gap')).toBeVisible();

  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settle(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -24 });
  await clickPlane(page, { x: 30, y: 24 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await clickPlane(page, { x: -15, y: 0 });
  await clickPlane(page, { x: -10, y: 0 });
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await live(page))?.entities.filter((e) => e.kind === 'circle').length).toBe(1);
  await page.keyboard.press('d');
  await clickPlane(page, { x: -15, y: 5 });
  await clickPlane(page, { x: -30, y: 0 });
  await clickPlane(page, { x: -46, y: -10 });
  await expect(page.getByTestId('sketch-dimension-input')).toHaveValue('15');
  await page.getByTestId('sketch-dimension-input').fill('gap');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await live(page))?.constraints.filter((c) => c.constraint.kind === 'distanceToLine').length).toBe(1);
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as HookWindow).__sketchStudio.bodies()).length)).toBe(1);
  await settle(page);
}

test('a named size changed and the tab closed at once: reopening offers the edit, and the part has the new size', async ({ page, context }) => {
  test.setTimeout(240000);
  const errors = await open(page, 'p3-03c-safety-close');
  await buildPlate(page);
  expect(Math.abs((await holeFromLeft(page)) - 12)).toBeLessThan(TOL);
  // The volume is read from the app's own mesh, so it is compared with the value the app shows before the change, not a formula.
  const volumeBefore = await page.evaluate(() => Object.values((window as unknown as HookWindow).__sketchStudio.bodies())[0]!.volume);

  await page.getByTestId('param-expr-gap').fill('20 mm');
  await page.getByTestId('param-expr-gap').press('Enter');
  await page.close({ runBeforeUnload: true });

  const next = await context.newPage();
  await next.goto('/');
  await expect(next.getByTestId('recovery-dialog')).toBeVisible();
  await next.getByTestId('copy-restore').click();
  await expect(next.getByTestId('viewport-canvas')).toBeVisible();
  await expect(next.getByTestId('param-expr-gap')).toHaveValue('20 mm');
  await expect.poll(() => next.evaluate(() => Object.values((window as unknown as HookWindow).__sketchStudio.bodies())[0]?.volume ?? 0)).toBeGreaterThan(0);
  const volumeAfter = await next.evaluate(() => Object.values((window as unknown as HookWindow).__sketchStudio.bodies())[0]!.volume);
  expect(Math.abs(volumeAfter - volumeBefore) / volumeBefore, `volume ${volumeAfter} against ${volumeBefore}`).toBeLessThan(1e-6);
  expect(Math.abs((await holeFromLeft(next)) - 20)).toBeLessThan(TOL);
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});

test('several named-size edits in a row: all apply in order, and each one undoes on its own', async ({ page }) => {
  test.setTimeout(240000);
  const errors = await open(page, 'p3-03c-safety-quick');
  await buildPlate(page);

  await page.getByTestId('param-expr-gap').fill('14 mm');
  await page.getByTestId('param-expr-gap').press('Enter');
  await page.getByTestId('param-expr-gap').fill('16 mm');
  await page.getByTestId('param-expr-gap').press('Enter');
  await page.getByTestId('param-expr-gap').fill('18 mm');
  await page.getByTestId('param-expr-gap').press('Enter');
  await expect(page.getByTestId('param-expr-gap')).toHaveValue('18 mm');
  await settle(page);
  expect(Math.abs((await holeFromLeft(page)) - 18)).toBeLessThan(TOL);

  for (const expected of [16, 14, 12]) {
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByTestId('param-expr-gap')).toHaveValue(`${expected} mm`);
    await settle(page);
    expect(Math.abs((await holeFromLeft(page)) - expected)).toBeLessThan(TOL);
  }
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});

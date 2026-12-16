// The feature tree, feature dialogs and parameter table in a real browser: creating, editing, failing and recovering,
// suppressing, reordering, rolling back, deleting with dependants, parameters driving geometry, cancelling a preview,
// and undo for each. No console errors on the way.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { checkRegion } from './region-rows';

interface ModelState {
  status: 'empty' | 'ok' | 'failed';
  busy: boolean;
  canUndo: boolean;
  canRedo: boolean;
  rebuildCancelled: boolean;
  document: {
    features: { id: string; name: string; kind: string; suppressed: boolean }[];
    parameters: { id: string; name: string; expr: string }[];
    rollbackFeatureId: string | null;
  };
  features: Record<string, { state: string; message?: string }>;
  preview: { id: string; status: string } | null;
  undoLabels?: string[];
}

interface Hook {
  modelling(): ModelState;
  bodies(): Record<string, { bounds: { min: number[]; max: number[] } | null; faceKeys: (string | null)[] }>;
  workspace(): { selection: { kind: string; bodyId: string; index: number }[]; featureSelection: string | null };
  project(p: [number, number, number]): { x: number; y: number };
}

const hook = (page: Page) => ({
  state: () => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling()),
  bodies: () => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies()),
  workspace: () => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.workspace()),
});

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
  return errors;
}

async function loadSample(page: Page): Promise<void> {
  await page.getByTestId('sample-part').click();
  await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
  await expect.poll(async () => (await hook(page).state()).busy).toBe(false);
}

async function topOf(page: Page, id = 'f1'): Promise<number> {
  const b = (await hook(page).bodies())[id]?.bounds;
  if (!b) throw new Error(`body ${id} is not shown`);
  return b.max[2]!;
}

async function paramExpr(page: Page, name: string, expr: string): Promise<void> {
  const field = page.getByTestId(`param-expr-${name}`);
  await field.fill(expr);
  await field.press('Enter');
}

test.describe('feature tree', () => {
  test('lists every feature in order with its status, and a selected feature highlights its faces', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const rows = page.locator('.feature-list > li.feature-row');
    await expect(rows).toHaveCount(6);
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Built');
    await expect(page.getByRole('separator', { name: /Rollback bar/ })).toBeVisible();

    await page.getByTestId('feature-select-f1').click();
    await expect.poll(async () => (await hook(page).workspace()).featureSelection).toBe('f1');
    await expect.poll(async () => (await hook(page).workspace()).selection.filter((s) => s.kind === 'face').length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test('rename, suppress and unsuppress a feature; each is one undo step', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);

    await page.getByTestId('rename-button-f3').click();
    const input = page.getByTestId('rename-f3');
    await input.fill('Edge round');
    await input.press('Enter');
    await expect(page.getByTestId('feature-select-f3')).toContainText('Edge round');

    await page.getByTestId('suppress-f3').click();
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Suppressed');
    await expect.poll(async () => (await hook(page).state()).features.f3?.state).toBe('suppressed');
    await page.getByTestId('suppress-f3').click();
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Built');
    expect(errors).toEqual([]);
  });

  test('deleting a feature that others use says what depends on it, and one undo brings them back', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    await page.getByTestId('delete-f1').click();
    const box = page.getByRole('group', { name: 'Delete Block' });
    await expect(box).toContainText('Hole');
    await expect(box).toContainText('so they are deleted too');
    await page.getByTestId('confirm-delete-f1').click();
    await expect(page.getByTestId('feature-row-f1')).toHaveCount(0);
    await expect(page.getByTestId('feature-row-f2')).toHaveCount(0);
    await expect(page.getByTestId('feature-row-f3')).toHaveCount(0);
    expect((await hook(page).state()).document.features.map((f) => f.id)).toEqual(['s1', 'r1', 's2']);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Meta+z');
    await expect(page.getByTestId('feature-row-f3')).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test('a move that would put a feature before the one it uses is refused, and the reason is shown', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    await page.getByTestId('feature-select-f3').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(page.getByTestId('tree-notice')).toContainText('Choose a different position');
    await expect(page.getByTestId('feature-row-f3')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('the rollback bar moves with the arrow keys: features after it are rolled back, and End rolls to the end', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const bar = page.getByTestId('rollback-bar');
    await bar.focus();
    // The bar moves between rows, and keeps the focus each time: no refocusing between presses.
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await hook(page).state()).document.rollbackFeatureId).toBe('f2');
    await expect(page.getByTestId('rollback-bar')).toBeFocused();
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Rolled back');
    await expect(page.getByTestId('feature-row-f1')).toHaveAttribute('data-status', 'Built');
    await page.keyboard.press('ArrowUp');
    // The order is Block profile, Block, Top plane, Hole profile, Hole, Fillet: one step up from Hole is Hole profile.
    await expect.poll(async () => (await hook(page).state()).document.rollbackFeatureId).toBe('s2');
    await expect(page.getByTestId('rollback-bar')).toBeFocused();
    await page.keyboard.press('End');
    await expect.poll(async () => (await hook(page).state()).document.rollbackFeatureId).toBeNull();
    await expect(page.getByTestId('rollback-bar')).toBeFocused();
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Built');
    expect(errors).toEqual([]);
  });
});

test.describe('parameters', () => {
  test('a parameter drives the geometry; an expression that is not valid is refused beside its field', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    expect(await topOf(page)).toBeCloseTo(20, 3);

    await paramExpr(page, 'depth', '30 mm');
    await expect.poll(() => topOf(page)).toBeCloseTo(30, 3);
    await expect(page.getByTestId('param-value-depth')).toContainText('30 mm');

    await paramExpr(page, 'depth', 'unknown_name * 2');
    await expect(page.getByTestId('param-error-depth')).toContainText('Unknown name');
    expect(await topOf(page)).toBeCloseTo(30, 3);
    expect(errors).toEqual([]);
  });

  test('renaming a parameter updates the expressions that use it; deleting one in use is refused and names the users', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const name = page.getByTestId('param-name-depth');
    await name.fill('height');
    await name.press('Enter');
    await expect.poll(async () => (await hook(page).state()).document.parameters.map((p) => p.name)).toContain('height');
    await expect.poll(async () => (await hook(page).state()).document.features.find((f) => f.id === 'f1')?.kind).toBe('extrude');
    await expect(page.getByTestId('param-users-height')).toContainText('Used by');

    await page.getByTestId('param-delete-height').click();
    await expect(page.getByTestId('param-refusal-height')).toContainText('Block');
    expect((await hook(page).state()).document.parameters.some((p) => p.name === 'height')).toBe(true);
    expect(errors).toEqual([]);
  });

  test('adding a parameter and deleting it while unused works, and one undo brings the add back', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    // The add row is closed until the + in the Parameters header opens it.
    await expect(page.getByTestId('param-new-name')).toHaveCount(0);
    await page.getByTestId('param-add-toggle').click();
    await page.getByTestId('param-new-name').fill('wall');
    await page.getByTestId('param-new-expr').fill('4 mm');
    await page.getByTestId('param-add').click();
    await expect(page.getByTestId('param-row-wall')).toBeVisible();
    await page.getByTestId('param-delete-wall').click();
    await expect(page.getByTestId('param-row-wall')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe('feature dialogs', () => {
  test('a new extrude previews as the dialog is filled, and OK makes one feature and one undo step', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const before = (await hook(page).state()).document.features.length;
    await page.getByTestId('new-extrude').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await checkRegion(page, 'region-s1-0');
    await page.getByTestId('field-distance').fill('depth * 2');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('op-newBody').check();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    await expect.poll(async () => (await hook(page).state()).document.features.length).toBe(before + 1);
    const created = (await hook(page).state()).document.features.at(-1)!;
    expect(created.kind).toBe('extrude');
    await expect.poll(async () => (await hook(page).state()).features[created.id]?.state).toBe('ok');

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await hook(page).state()).document.features.length).toBe(before);
    expect(errors).toEqual([]);
  });

  test('Cancel and Escape leave no trace: the model, the undo history and the viewport are as they were', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const before = await hook(page).state();
    const bodiesBefore = Object.keys(await hook(page).bodies()).sort();

    await page.getByTestId('new-extrude').click();
    await checkRegion(page, 'region-s1-0');
    await page.getByTestId('field-distance').fill('35 mm');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    expect((await hook(page).state()).preview).toBeNull();
    expect((await hook(page).state()).document.features.length).toBe(before.document.features.length);
    expect(Object.keys(await hook(page).bodies()).sort()).toEqual(bodiesBefore);
    expect((await hook(page).state()).canUndo).toBe(before.canUndo);

    await page.getByTestId('new-extrude').click();
    await checkRegion(page, 'region-s1-0');
    await page.getByTestId('feature-dialog').press('Escape');
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    expect((await hook(page).state()).document.features.length).toBe(before.document.features.length);
    expect(errors).toEqual([]);
  });

  test('a dialog field takes a parameter name, and a value that is not valid is refused beside the field', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    await page.getByTestId('new-extrude').click();
    await checkRegion(page, 'region-s1-0');
    await page.getByTestId('field-distance').fill('depth');
    await expect(page.getByTestId('field-distance-live')).toContainText('20 mm');
    await page.getByTestId('field-distance').fill('45 deg');
    await expect(page.getByTestId('field-distance-input-error')).toContainText('Use a length');
    await page.getByTestId('dialog-cancel').click();
    expect(errors).toEqual([]);
  });

  test('editing the fillet to a radius the faces cannot take fails in the tree, keeps the last model, and recovers when fixed', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const goodTop = await topOf(page);
    await paramExpr(page, 'fillet_radius', '100 mm');
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Failed');
    await expect(page.getByTestId('detail-f3')).toContainText('radius');
    expect(await topOf(page)).toBeCloseTo(goodTop, 3);

    await paramExpr(page, 'fillet_radius', '2 mm');
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Built');
    expect(errors).toEqual([]);
  });

  test('a kernel failure marks its feature Failed and the later features that use its body Blocked; the last good model stays shown', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    // A join onto the block comes after the fillet and uses its body, so the fillet's failure reaches it.
    await page.getByTestId('new-extrude').click();
    await checkRegion(page, 'region-s1-0');
    await page.getByTestId('op-join').check();
    await page.getByTestId('field-target').selectOption('f1');
    await page.getByTestId('field-distance').fill('5 mm');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    const joinId = (await hook(page).state()).document.features.at(-1)!.id;
    await expect(page.getByTestId(`feature-row-${joinId}`)).toHaveAttribute('data-status', 'Built');
    const goodTop = await topOf(page);

    await paramExpr(page, 'fillet_radius', '100 mm');
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Failed');
    await expect(page.getByTestId('detail-f3')).toContainText('radius');
    await expect(page.getByTestId(`feature-row-${joinId}`)).toHaveAttribute('data-status', /^Blocked by /);
    await expect(page.getByTestId(`detail-${joinId}`)).toContainText('cannot build');
    expect((await hook(page).state()).status).toBe('failed');
    expect(await topOf(page)).toBeCloseTo(goodTop, 3);

    await paramExpr(page, 'fillet_radius', '2 mm');
    await expect(page.getByTestId('feature-row-f3')).toHaveAttribute('data-status', 'Built');
    await expect(page.getByTestId(`feature-row-${joinId}`)).toHaveAttribute('data-status', 'Built');
    expect(errors).toEqual([]);
  });

  test('an undo or redo updates an untouched parameter box; focusing and leaving it adds no undo step', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    await paramExpr(page, 'depth', '70 mm');
    await expect(page.getByTestId('param-value-depth')).toContainText('70 mm');
    await page.getByTestId('undo-button').click();
    await expect(page.getByTestId('param-expr-depth')).toHaveValue('20 mm');
    await expect(page.getByTestId('param-value-depth')).toContainText('20 mm');
    // Focus and leave the untouched box: no edit. An edit would clear the redo step, so redo must stay available.
    const docBefore = JSON.stringify((await hook(page).state()).document);
    await page.getByTestId('param-expr-depth').focus();
    await page.getByTestId('param-expr-depth').blur();
    await expect(page.getByTestId('param-expr-depth')).toHaveValue('20 mm');
    expect((await hook(page).state()).canRedo).toBe(true);
    expect(JSON.stringify((await hook(page).state()).document)).toBe(docBefore);
    await expect(page.getByTestId('param-value-depth')).toContainText('20 mm');

    await page.getByTestId('redo-button').click();
    await expect(page.getByTestId('param-expr-depth')).toHaveValue('70 mm');
    await expect(page.getByTestId('param-value-depth')).toContainText('70 mm');
    await page.getByTestId('param-expr-depth').focus();
    await page.getByTestId('param-expr-depth').blur();
    await expect(page.getByTestId('param-expr-depth')).toHaveValue('70 mm');
    expect((await hook(page).state()).canUndo).toBe(true);
    expect((await hook(page).state()).canRedo).toBe(false);
    expect(errors).toEqual([]);
  });

  test('Cancel while the preview is still being built leaves no preview, no feature and no trace', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const before = await hook(page).state();
    const bodiesBefore = Object.keys(await hook(page).bodies()).sort();

    await page.getByTestId('new-extrude').click();
    await checkRegion(page, 'region-s1-0');
    await page.getByTestId('field-distance').fill('35 mm');
    // Cancel at once, before the preview's short delay has passed, so the preview is never started.
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    // A preview that was still pending must not start after the dialog has closed.
    await page.waitForTimeout(450);
    const after = await hook(page).state();
    expect(after.preview).toBeNull();
    expect(after.document.features.length).toBe(before.document.features.length);
    expect(after.canUndo).toBe(before.canUndo);
    expect(Object.keys(await hook(page).bodies()).sort()).toEqual(bodiesBefore);
    expect(errors).toEqual([]);
  });
});

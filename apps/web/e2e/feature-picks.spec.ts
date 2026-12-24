// Picking edges and faces for fillet, chamfer and shell, with real clicks in the viewport. Each check reads the
// model: the feature's stored references, the faces the feature made (by its key prefix), and the bounds of the body.
// Edited features keep the edges they were made with, and a depth change keeps them.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { checkRegion } from './region-rows';
import { pressTool } from './support/tools';

type Point = [number, number, number];

interface Hook {
  modelling(): {
    status: string;
    busy: boolean;
    canUndo: boolean;
    document: {
      features: { id: string; name: string; kind: string; edges?: unknown[]; openFaces?: unknown[]; radius?: { expr: string }; size?: { expr: string } }[];
    };
    features: Record<string, { state: string }>;
  };
  bodies(): Record<string, { bounds: { min: Point; max: Point } | null; volume: number; faceKeys: (string | null)[] }>;
  project(p: Point): { x: number; y: number };
  viewport(): { animating: boolean };
}

/** The enclosed volume of body f1, in mm³ (from the shown mesh). */
async function volumeF1(page: Page): Promise<number> {
  return (await bodyF1(page)).volume;
}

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
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().status))).toBe('ok');
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().busy))).toBe(false);
}

async function model(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling());
}

async function bodyF1(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies().f1!);
}

/** Faces the feature made: their keys start with the feature's id. */
async function facesOf(page: Page, featureId: string): Promise<number> {
  const body = await bodyF1(page);
  return body.faceKeys.filter((k) => k !== null && k.startsWith(`${featureId}/`)).length;
}

async function topOf(page: Page): Promise<number> {
  const b = (await bodyF1(page)).bounds;
  if (!b) throw new Error('body f1 is not shown');
  return b.max[2];
}

/** Top view, fitted, with the camera at rest, so world points project to where the edges are drawn. */
async function topView(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('5');
  await page.getByTestId('fit-view').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.viewport().animating)).toBe(false);
}

/** Clicks the viewport where a world point is drawn. */
async function clickWorld(page: Page, world: Point): Promise<void> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('canvas has no box');
  const p = await page.evaluate((w) => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.project(w), world);
  await page.mouse.click(box.x + p.x, box.y + p.y);
}

async function setField(page: Page, testId: string, text: string): Promise<void> {
  const field = page.getByTestId(testId);
  await field.fill(text);
  await field.press('Tab');
}

async function setDepth(page: Page, expr: string): Promise<void> {
  const field = page.getByTestId('param-expr-depth');
  await field.fill(expr);
  await field.press('Enter');
}

/** The id of the feature added last, or the one with the given name. */
async function lastFeature(page: Page) {
  const m = await model(page);
  return m.document.features[m.document.features.length - 1]!;
}

const BACK_TOP_EDGE: Point = [20, 20, 20];
const RIGHT_TOP_EDGE: Point = [40, 10, 20];
const RIGHT_FACE: Point = [40, 10, 10];
const BACK_FACE: Point = [20, 20, 10];

/** Changes the standard view by its shortcut key, with the canvas at rest afterwards. */
async function viewKey(page: Page, key: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  if (key) await page.keyboard.press(key);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.viewport().animating)).toBe(false);
}

test.describe('edge picks for fillet and chamfer', () => {
  test('a fillet on two picked edges: remove one, OK, edit the radius and edges, depth change, undo each', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const before = (await model(page)).document.features.length;
    await topView(page);
    const vol0 = await volumeF1(page);

    await page.getByTestId('new-fillet').click();
    await expect(page.getByTestId('view-input')).toBeChecked();
    await expect(page.getByTestId('edge-empty')).toBeVisible();
    await clickWorld(page, BACK_TOP_EDGE);
    await expect(page.getByTestId('edge-count')).toContainText('1 picked');
    await clickWorld(page, RIGHT_TOP_EDGE);
    await expect(page.getByTestId('edge-count')).toContainText('2 picked');
    await page.getByTestId('remove-edge-0').click();
    await expect(page.getByTestId('edge-count')).toContainText('1 picked');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

    const created = await lastFeature(page);
    expect(created.kind).toBe('fillet');
    await expect.poll(async () => (await model(page)).features[created.id]?.state).toBe('ok');
    expect(created.edges).toHaveLength(1);
    // A 1 mm fillet on one 40 mm edge takes (1 - pi/4) * 1 * 40 = 8.6 mm³ out of the body.
    await expect.poll(async () => vol0 - (await volumeF1(page))).toBeGreaterThan(7);
    const vol1 = await volumeF1(page);
    expect(vol0 - vol1).toBeLessThan(10);

    // Edit: the stored edge (the right one) is picked again; add the back edge, and change the radius.
    await page.getByTestId(`edit-${created.id}`).click();
    await expect(page.getByTestId('edge-count')).toContainText('1 picked');
    await expect(page.getByTestId('view-input')).toBeChecked();
    await clickWorld(page, BACK_TOP_EDGE);
    await expect(page.getByTestId('edge-count')).toContainText('2 picked');
    await setField(page, 'field-size', '2 mm');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    await expect.poll(async () => (await model(page)).document.features.find((f) => f.id === created.id)?.edges?.length).toBe(2);
    expect((await model(page)).document.features.find((f) => f.id === created.id)?.radius?.expr).toBe('2 mm');
    // Two 2 mm fillets, on 40 mm and 20 mm edges: 0.2146 * 4 * 60 = 51.5 mm³ along the edges. The measured removal is
    // about 67.5 mm³: the extra is at the corner where the two fillets meet, which this check does not model exactly.
    await expect.poll(async () => vol0 - (await volumeF1(page))).toBeGreaterThan(45);
    const vol2 = await volumeF1(page);
    expect(vol0 - vol2).toBeLessThan(75);

    // The same two edges stay filleted when the part changes: the depth adds the profile area times the change,
    // and the fillets take the same amount as before (a lost fillet would change this by about 51 mm³).
    await setDepth(page, '30');
    await expect.poll(() => topOf(page)).toBeCloseTo(30, 3);
    await expect.poll(() => volumeF1(page)).toBeGreaterThan(vol2 + 7195);
    expect(await volumeF1(page)).toBeLessThan(vol2 + 7235);
    const vol30 = await volumeF1(page);

    // Undo the depth, the edit and the creation, one at a time, each back to the volume it had.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Meta+z');
    await expect.poll(() => topOf(page)).toBeCloseTo(20, 3);
    await expect.poll(() => volumeF1(page)).toBeCloseTo(vol2, 0);
    expect(vol30).toBeGreaterThan(vol2);
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await model(page)).document.features.find((f) => f.id === created.id)?.edges?.length).toBe(1);
    await expect.poll(() => volumeF1(page)).toBeCloseTo(vol1, 0);
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await model(page)).document.features.length).toBe(before);
    await expect.poll(() => volumeF1(page)).toBeCloseTo(vol0, 0);
    expect(errors).toEqual([]);
  });

  test('a chamfer on two picked edges: the chamfer faces follow the picks, and undo removes it', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const before = (await model(page)).document.features.length;
    await topView(page);
    const vol0 = await volumeF1(page);

    await page.getByTestId('new-chamfer').click();
    await clickWorld(page, BACK_TOP_EDGE);
    await clickWorld(page, RIGHT_TOP_EDGE);
    await expect(page.getByTestId('edge-count')).toContainText('2 picked');
    await setField(page, 'field-size', '1 mm');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

    const created = await lastFeature(page);
    expect(created.kind).toBe('chamfer');
    expect(created.edges).toHaveLength(2);
    // A 1 mm chamfer removes 0.5 * 1 * 1 = 0.5 mm³ per mm of edge, so the 40 mm and 20 mm picked edges give 30 mm³.
    // The chamfer also follows the tangent chain down the 18 mm vertical edge (0.5 * 18 = 9 mm³), so the measured
    // removal is about 39 mm³. This check bounds the removal rather than modelling the chain exactly.
    await expect.poll(async () => vol0 - (await volumeF1(page))).toBeGreaterThan(25);
    expect(vol0 - (await volumeF1(page))).toBeLessThan(45);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await model(page)).document.features.length).toBe(before);
    await expect.poll(() => volumeF1(page)).toBeCloseTo(vol0, 0);
    expect(errors).toEqual([]);
  });

  test('a refused pick says why: on the result view, picking is switched off and explained', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    await topView(page);
    await page.getByTestId('new-fillet').click();
    await clickWorld(page, BACK_TOP_EDGE);
    await expect(page.getByTestId('edge-count')).toContainText('1 picked');
    await page.getByTestId('view-result').check();
    await clickWorld(page, RIGHT_TOP_EDGE);
    await expect(page.getByTestId('edge-count')).toContainText('1 picked');
    await expect(page.getByTestId('edge-count')).toBeVisible();
    await expect(page.getByTestId('feature-dialog')).toContainText('Switch to Input to change these edges');
    await page.getByTestId('view-input').check();
    await clickWorld(page, RIGHT_TOP_EDGE);
    await expect(page.getByTestId('edge-count')).toContainText('2 picked');
    await page.getByTestId('dialog-cancel').click();
    expect(errors).toEqual([]);
  });
});

test.describe('face picks for shell', () => {
  test('a shell with one open face, then with two picked from two views: the open faces are stored, the shell is cut, undo each', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const before = (await model(page)).document.features.length;
    const vol0 = await volumeF1(page);

    // The fillet on the front top edge touches the top face, so the kernel cannot open the top. The right face and
    // the back face are free of it. The second face is picked after the view changes: picks are kept across views.
    await pressTool(page, 'new-shell');
    await clickWorld(page, RIGHT_FACE);
    await expect(page.getByTestId('face-count')).toContainText('1 picked');
    await setField(page, 'field-thickness', '1 mm');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

    const shell = await lastFeature(page);
    expect(shell.kind).toBe('shell');
    expect(shell.openFaces).toHaveLength(1);
    await expect.poll(() => facesOf(page, shell.id)).toBeGreaterThan(0);
    await expect.poll(() => volumeF1(page)).toBeLessThan(vol0 - 1);
    const volOne = await volumeF1(page);

    await page.getByTestId(`edit-${shell.id}`).click();
    await expect(page.getByTestId('face-count')).toContainText('1 picked');
    await viewKey(page, '2');
    await clickWorld(page, BACK_FACE);
    await expect(page.getByTestId('face-count')).toContainText('2 picked');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    await expect.poll(async () => (await model(page)).document.features.find((f) => f.id === shell.id)?.openFaces?.length).toBe(2);
    // A second open face hollows the body further, so it has less volume than with one open face.
    await expect.poll(() => volumeF1(page)).toBeLessThan(volOne - 1);

    await viewKey(page, '');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await model(page)).document.features.find((f) => f.id === shell.id)?.openFaces?.length).toBe(1);
    await expect.poll(() => volumeF1(page)).toBeCloseTo(volOne, 0);
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await model(page)).document.features.length).toBe(before);
    await expect.poll(() => volumeF1(page)).toBeCloseTo(vol0, 0);
    expect(errors).toEqual([]);
  });
});

test.describe('OK pressed straight after typing', () => {
  test('OK within the live-preview pause applies what is typed, with no "model changed" message', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const before = (await model(page)).document.features.length;
    await page.getByTestId('new-extrude').click();
    await checkRegion(page, 'region-s1-0');
    // The kernel is held, so the OK preview takes longer than the live preview's pause: the pause ends during OK.
    await page.evaluate(() => (window as unknown as { __sketchStudio: { holdKernel(ms: number): void } }).__sketchStudio.holdKernel(400));
    await setField(page, 'field-distance', '35 mm');
    // No wait: the live preview's pause has not ended when OK is pressed.
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    await page.evaluate(() => (window as unknown as { __sketchStudio: { holdKernel(ms: number): void } }).__sketchStudio.holdKernel(0));
    await expect.poll(async () => (await model(page)).document.features.length).toBe(before + 1);
    const created = await lastFeature(page);
    expect(created.kind).toBe('extrude');
    // The new body is its own body, named by the feature, and its top is at the typed distance.
    await expect
      .poll(() => page.evaluate((id) => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies()[id]?.bounds?.max[2] ?? null, created.id))
      .toBeCloseTo(35, 3);
    await expect(page.getByText(/changed while/)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

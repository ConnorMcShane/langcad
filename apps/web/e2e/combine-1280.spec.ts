// Combine at 1280 x 800 with real mouse clicks (P5-02). The main body is a 60 x 60 x 10 block (36000 mm3), from x -30 to
// 30. The tool body is a 20 x 20 x 10 block from x 20 to 40 (4000 mm3); the two overlap in x 20..30 (2000 mm3).
// - Join: 36000 + 4000 - 2000 = 38000 mm3. Subtract: 36000 - 2000 = 34000 mm3. Intersect: 2000 mm3.
// - A cylinder, radius 3 and 10 high, centred at (25, 0) lies inside the block: 282.74 mm3 (pi x 3^2 x 10).
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { BLOCK_VOLUME, bodyVolumes, clickPlane, clickWorld, expectVolume, makeBlock, open, waitIdle } from './pattern-helpers';

const TOOL = 4000;
const OVERLAP = 2000;
const CYL = Math.PI * 9 * 10;

/** A rectangle drawn on the Top plane from p0 to p1, extruded as a new body. */
async function makeRectBody(page: Page, p0: [number, number], p1: [number, number], height: string): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: p0[0], y: p0[1] });
  await clickPlane(page, { x: p1[0], y: p1[1] });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill(height);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

/** A circle of radius r at the centre, on the Top plane, extruded as a new body. */
async function makeCircleBody(page: Page, c: [number, number], r: number, height: string): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('c');
  await clickPlane(page, { x: c[0], y: c[1] });
  await clickPlane(page, { x: c[0] + r, y: c[1] });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill(height);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

/**
 * The bodies on screen, as a sorted list of volumes, each within `tol` (relative) of the expected one. Volumes are read from
 * the tessellated mesh, so a curved body (a cylinder) is compared with a looser tolerance.
 */
async function expectBodies(page: Page, expected: number[], tol = 0.001): Promise<void> {
  const want = [...expected].sort((a, b) => a - b);
  await expect
    .poll(async () => {
      const v = (await bodyVolumes(page)).sort((a, b) => a - b);
      if (v.length !== want.length) return 'count ' + v.length;
      return v.every((x, i) => Math.abs(x - want[i]!) / want[i]! < tol) ? 'ok' : v.map((x) => x.toFixed(2)).join(',');
    })
    .toBe('ok');
}

/** Opens Combine from the toolbar: the main button is Join, the arrow lists Subtract and Intersect. */
async function openCombine(page: Page, method: 'join' | 'subtract' | 'intersect'): Promise<void> {
  if (method === 'join') {
    await page.getByTestId('new-combine').click();
  } else {
    await page.getByTestId('new-combine-menu').click();
    await page.getByTestId(`new-combine-${method}`).click();
  }
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
}

/** Main body by a click on its top face, tool body by a click on the tool's top face. */
async function pickMainAndTool(page: Page, tool: [number, number, number]): Promise<void> {
  await clickWorld(page, [-25, 0, 10]);
  await clickWorld(page, tool);
}

test('join: a 60 x 60 x 10 block and a 20 x 20 x 10 block that overlaps it by 2000 mm3 make 38000 mm3, one body', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeRectBody(page, [20, -10], [40, 10], '10 mm');
  await expectBodies(page, [BLOCK_VOLUME, TOOL]);
  await openCombine(page, 'join');
  await pickMainAndTool(page, [35, 0, 10]);
  await expect(page.getByTestId('combine-summary')).toContainText('into');
  await expectVolume(page, BLOCK_VOLUME + TOOL - OVERLAP);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME + TOOL - OVERLAP]);
  expect(errors).toEqual([]);
});

test('subtract: 36000 - 2000 = 34000 mm3; the tool is used up; the edit keeps the picks and the subtract', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeRectBody(page, [20, -10], [40, 10], '10 mm');
  await openCombine(page, 'subtract');
  await pickMainAndTool(page, [35, 0, 10]);
  await expectVolume(page, BLOCK_VOLUME - OVERLAP);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME - OVERLAP]);
  // Edit: the stored main body and tool come back, so OK with nothing changed works.
  await page.getByText('Combine 1', { exact: true }).first().dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('field-combine-op')).toHaveValue('subtract');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME - OVERLAP]);
  expect(errors).toEqual([]);
});

test('intersect: the shared 10 x 20 x 10 = 2000 mm3 is kept, and the tool is used up', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeRectBody(page, [20, -10], [40, 10], '10 mm');
  await openCombine(page, 'intersect');
  await pickMainAndTool(page, [35, 0, 10]);
  await expectVolume(page, OVERLAP);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [OVERLAP]);
  expect(errors).toEqual([]);
});

test('a cylinder as the tool, not kept: 36000 - 282.74 mm3, one body; kept: that body and the cylinder, 282.74 mm3', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeCircleBody(page, [25, 0], 3, '10 mm');
  await expectBodies(page, [BLOCK_VOLUME, CYL], 0.005);
  await openCombine(page, 'subtract');
  await clickWorld(page, [-25, 0, 10]);
  await clickWorld(page, [25, 0, 10]);
  await expectVolume(page, BLOCK_VOLUME - CYL);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME - CYL], 0.005);
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME, CYL], 0.005);

  await openCombine(page, 'subtract');
  await clickWorld(page, [-25, 0, 10]);
  await clickWorld(page, [25, 0, 10]);
  await page.getByTestId('field-keep-tools').check();
  await expectVolume(page, BLOCK_VOLUME - CYL);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME - CYL, CYL], 0.005);
  expect(errors).toEqual([]);
});

test('a changed size of the tool, then the result: 36000 - 1000 = 35000 mm3 once the tool is 5 mm high', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeRectBody(page, [20, -10], [40, 10], '10 mm');
  await openCombine(page, 'subtract');
  await pickMainAndTool(page, [35, 0, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME - OVERLAP]);
  // The tool's extrude is the second feature: 5 mm high, its overlap is 10 x 20 x 5 = 1000 mm3.
  await page.getByText('Extrude 2', { exact: true }).first().dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('5 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME - 1000]);
  expect(errors).toEqual([]);
});

test('the combine is one undo step, and it saves and reloads', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeRectBody(page, [20, -10], [40, 10], '10 mm');
  await openCombine(page, 'subtract');
  await pickMainAndTool(page, [35, 0, 10]);
  await page.getByTestId('dialog-ok').click();
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME - OVERLAP]);
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME, TOOL]);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME - OVERLAP]);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await expectBodies(page, [BLOCK_VOLUME - OVERLAP]);
  expect(errors).toEqual([]);
});

test('reopening a join lists the bodies as they were before it, the consumed tool ticked; a changed tool and main are kept after a reload', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeRectBody(page, [20, -10], [40, 10], '10 mm');
  // A third body touching the main block along its back edge (y 30): it is not yet part of the join.
  await makeRectBody(page, [-10, 30], [10, 40], '10 mm');
  await openCombine(page, 'join');
  await pickMainAndTool(page, [35, 0, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectBodies(page, [BLOCK_VOLUME + TOOL - OVERLAP, 2000]);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByText('Combine 1', { exact: true }).first().dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  // The list is the bodies before the join: the consumed Extrude 2 is still listed and ticked, with the main body.
  await expect(page.getByLabel('Extrude 2 is a tool body')).toBeChecked();
  await expect(page.getByLabel('Extrude 1 is the main body')).toBeChecked();
  await expect(page.getByLabel('Extrude 3 is a tool body')).not.toBeChecked();
  // The bodies are shown as the input, so the tools can be clicked: the view is on the input, not the result.
  await expect(page.getByTestId('view-input')).toBeChecked();
  // Change the main body to Extrude 3, tick Extrude 1 as the tool, untick Extrude 2.
  await page.getByLabel('Extrude 3 is the main body').check();
  await page.getByLabel('Extrude 1 is a tool body').check();
  await page.getByLabel('Extrude 2 is a tool body').uncheck();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  // The stored feature holds the new main body and tool; the untouched Extrude 2 is a body of its own again.
  const picked = await page.evaluate(() => {
    const doc = (window as unknown as { __sketchStudio: { modelling(): { document: { features: { id: string; name: string; kind: string; target?: string; tools?: string[] }[] } } } }).__sketchStudio.modelling().document;
    const byName = (n: string) => doc.features.find((f) => f.name === n)?.id;
    const combine = doc.features.find((f) => f.kind === 'boolean')!;
    return { target: combine.target === byName('Extrude 3'), tools: combine.tools?.join() === byName('Extrude 1') };
  });
  expect(picked).toEqual({ target: true, tools: true });
  await expectBodies(page, [BLOCK_VOLUME + 2000, TOOL]);
  expect(errors).toEqual([]);
});

test('refusals in plain words change nothing: a tool that does not touch, and a subtract that leaves nothing', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await makeRectBody(page, [40, -10], [60, 10], '10 mm');
  await openCombine(page, 'join');
  await pickMainAndTool(page, [50, 0, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toContainText('does not touch');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, [BLOCK_VOLUME, TOOL]);

  await makeRectBody(page, [-40, -40], [40, 40], '20 mm');
  await openCombine(page, 'subtract');
  await clickWorld(page, [-25, 0, 10]);
  await clickWorld(page, [35, 35, 20]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toContainText('leaves nothing');
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  expect(errors).toEqual([]);
});

test('OK on a combine that meets the body only along an edge: refused, nothing added; a full side-to-side join works', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  // Corner to corner: the tool's near edge lies on the block's vertical edge at x 30, y 30. Only an edge is shared.
  await makeRectBody(page, [30, 30], [50, 50], '10 mm');
  const combinesBefore = await combineCount(page);
  await openCombine(page, 'join');
  await pickMainAndTool(page, [40, 40, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('feature-dialog')).toContainText('only along an edge or at a point');
  expect(await combineCount(page)).toBe(combinesBefore);
  await page.getByTestId('dialog-cancel').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await expectBodies(page, [BLOCK_VOLUME, TOOL]);

  // A tool on the whole right-hand side of the block (x 30..50, y -30..30 would be too big): x 30..50, y -10..10.
  await makeRectBody(page, [30, -10], [50, 10], '10 mm');
  await openCombine(page, 'join');
  await pickMainAndTool(page, [40, 0, 10]);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  expect(errors).toEqual([]);
});

/** The number of Combine features in the model. */
async function combineCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as any).__sketchStudio.modelling().document.features.filter((f: any) => f.kind === 'boolean').length);
}

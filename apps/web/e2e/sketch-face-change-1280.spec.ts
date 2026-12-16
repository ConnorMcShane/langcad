// P3-07b at 1280 px with real mouse clicks. Two blocks, B after A. A circle is sketched on the top of block A, and block A is
// then suppressed (a real edit): the sketch row says it cannot build, and offers Change plane. Block B comes before the
// sketch in the tree, so its top is a valid new face (a face of a later body is refused by the order rule). The row's Change plane button (and the menu's) is used to choose the top of block B, and the sketch builds again.
// Then the bottom of block B and its -X face are sketched on, with screenshots of the shading.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
type V3 = [number, number, number];
interface LocalWindow {
  __sketchMode: { planeToPixel(p: Pt): Pt | null; frame(): { normal: V3 } | null };
  __sketchStudio: {
    viewport(): { animating: boolean };
    bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
    project(p: V3): Pt;
    modelling(): {
      document: { features: { id: string; name: string; kind: string; suppressed?: boolean; plane?: { kind: string } }[] };
    };
  };
}

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p307b/';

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
    if (!window.sessionStorage.getItem('face-change-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('face-change-1280-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

async function settle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.viewport().animating)).toBe(false);
}

async function click(page: Page, px: Pt): Promise<void> {
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function worldPx(page: Page, p: V3): Promise<Pt> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  const c = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.project(q), p);
  return { x: box!.x + c.x, y: box!.y + c.y };
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await click(page, px);
}

async function features(page: Page) {
  return page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.modelling().document.features);
}

async function frameNormal(page: Page): Promise<V3 | null> {
  const f = await page.evaluate(() => (window as unknown as LocalWindow).__sketchMode.frame());
  return f ? f.normal : null;
}

async function drawRectangle(page: Page, a: Pt, b: Pt): Promise<void> {
  await page.keyboard.press('r');
  await clickPlane(page, a);
  await clickPlane(page, b);
  await page.keyboard.press('Escape');
}

async function extrude(page: Page, distance: string): Promise<void> {
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill(distance);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
}

test.setTimeout(150_000);

test('a face sketch whose face is removed says so, changes to a new face, and builds again; bottom and -X faces take sketches', async ({
  page,
}) => {
  const errors = await open(page);

  // Block A: 60 x 40 x 10 on Top.
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-pick-prompt')).toHaveText('Pick a plane or a flat face');
  await page.getByTestId('tree-plane-xy').click();
  await settle(page);
  await drawRectangle(page, { x: -30, y: -20 }, { x: 30, y: 20 });
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await extrude(page, '10 mm');
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as LocalWindow).__sketchStudio.bodies()).length)).toBe(1);

  // Block B: 20 x 20 x 10 beside it, a new body on Top.
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await settle(page);
  await drawRectangle(page, { x: 60, y: -10 }, { x: 80, y: 10 });
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await extrude(page, '10 mm');
  await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as LocalWindow).__sketchStudio.bodies()).length)).toBe(2);
  await settle(page);

  // A circle on the top of block A.
  await settle(page);
  await page.getByTestId('sketch-start').click();
  await settle(page);
  await click(page, await worldPx(page, [-20, 10, 10]));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  await settle(page);
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 0 });
  await clickPlane(page, { x: 8, y: 0 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  const onTop = (await features(page)).find((f) => f.kind === 'sketch' && f.plane?.kind === 'face')!;
  const blockA = (await features(page)).find((f) => f.kind === 'extrude')!;

  // A real edit: block A is suppressed. Its top face is no longer in the model, so the face sketch cannot build.
  await page.getByTestId(`suppress-${blockA.id}`).click();
  await expect(page.getByTestId(`detail-${onTop.id}`)).toContainText('cannot build');
  await expect(page.getByTestId(`feature-row-${onTop.id}`)).not.toHaveAttribute('data-status', 'Built');
  await expect(page.getByTestId(`change-plane-${onTop.id}`)).toBeVisible();
  await page.screenshot({ path: SHOTS + 'lost-face.png' });

  // The row's menu offers Change plane; Escape stops waiting and nothing changes.
  await page.getByTestId(`feature-row-${onTop.id}`).click({ button: 'right' });
  await page.getByTestId(`menu-change-plane-${onTop.id}`).click();
  await expect(page.getByTestId('sketch-pick-prompt')).toContainText('Pick a new plane or a flat face for');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // The row's button: the top of block B, a flat face that takes the sketch. The sketch builds again.
  await page.getByTestId(`change-plane-${onTop.id}`).click();
  await expect(page.getByTestId('sketch-pick-prompt')).toContainText('Pick a new plane or a flat face for');
  await settle(page);
  await click(page, await worldPx(page, [70, 0, 10]));
  await expect(page.getByTestId(`feature-row-${onTop.id}`)).toHaveAttribute('data-status', 'Built', { timeout: 15_000 });
  await expect(page.getByTestId(`detail-${onTop.id}`)).toHaveCount(0);
  await settle(page);
  const moved = (await features(page)).find((f) => f.id === onTop.id) as unknown as { plane: { kind: string; target: string } };
  expect(moved.plane.kind).toBe('face');
  expect(moved.plane.target).not.toBe(blockA.id);

  // The bottom of block B: from below (Bottom view, key 6), a sketch on it has normal -Z.
  await page.keyboard.press('6');
  await settle(page);
  await page.getByTestId('sketch-start').click();
  await settle(page);
  await click(page, await worldPx(page, [70, 0, 0]));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect(page.getByTestId('sketch-plane')).toHaveText('Face');
  expect((await frameNormal(page))![2]).toBeCloseTo(-1, 6);
  await settle(page);
  await page.screenshot({ path: SHOTS + 'bottom-face.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  // The -X face of block B: from the left (key 3), the sketch on it has normal -X.
  await page.keyboard.press('3');
  await settle(page);
  await page.getByTestId('sketch-start').click();
  await settle(page);
  await click(page, await worldPx(page, [60, 0, 5]));
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  const minusX = await frameNormal(page);
  expect(minusX![0]).toBeCloseTo(-1, 6);
  await settle(page);
  await page.screenshot({ path: SHOTS + 'minus-x-face.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);

  expect(errors).toEqual([]);
});

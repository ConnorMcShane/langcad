// Angled planes in use, with real clicks at 1280 x 800. The block is 60 x 60 x 10 (x -30..30, y -30..30, z 0..10) with a
// 20 mm through hole at (-16, 0): BLOCK = 36000 mm3, H = pi x 10^2 x 10 = 3141.59 mm3, so a block with its hole is 32858.41.
// Each plane's frame is worked out by hand in the comment of its test.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { BLOCK_VOLUME, bodyVolumes, clickWorld, expectVolume, holeAt, makeBlock, makePointSketchAt, open, visibleWall, waitIdle } from './pattern-helpers';
import { pressTool } from './support/tools';

const H = Math.PI * 10 * 10 * 10;
const S = Math.SQRT1_2;
type V3 = [number, number, number];
type Hook = {
  __sketchStudio: {
    bodies(): Record<string, { volume: number; bounds: { min: V3; max: V3 } }>;
    modelling(): { planes: Map<string, { normal: V3; origin: V3 }>; document: { features: { id: string; name: string; kind: string }[] } };
  };
};

/** The total volume of all bodies, within 0.1 %: a mirror that makes a second body is checked as a whole. */
async function expectTotal(page: Page, expected: number): Promise<void> {
  await expect
    .poll(async () => {
      const v = (await bodyVolumes(page)).reduce((a, b) => a + b, 0);
      return Math.abs(v - expected) / expected;
    }, { message: `total volume ${JSON.stringify(await bodyVolumes(page))} against ${expected}` })
    .toBeLessThan(0.001);
}

async function frameOf(page: Page, name: string): Promise<{ normal: V3; origin: V3 } | undefined> {
  return page.evaluate((n) => {
    const m = (window as unknown as Hook).__sketchStudio.modelling();
    const f = m.document.features.find((x) => x.name === n);
    const fr = f ? m.planes.get(f.id) : undefined;
    return fr ? { normal: fr.normal, origin: fr.origin } : undefined;
  }, name);
}

async function boundsOf(page: Page): Promise<{ min: V3; max: V3 }[]> {
  return page.evaluate(() => Object.values((window as unknown as Hook).__sketchStudio.bodies()).map((b) => b.bounds));
}

async function saveAndReload(page: Page): Promise<void> {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('project-name')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
}

async function hole(page: Page): Promise<void> {
  await makeBlock(page);
  await makePointSketchAt(page, [[-16, 0]]);
  await holeAt(page, [-16, 0, 0], { diameter: '20 mm' });
  await expectVolume(page, BLOCK_VOLUME - H);
}

/**
 * A world point on a plane, in the canvas and not under the open dialog, that the view picks as that plane. The points are
 * tried in a grid, so the test does not depend on where the dialog covers the view.
 */
async function clickPlaneInView(page: Page, plane: { origin: V3; u: V3; v: V3 }): Promise<void> {
  const hit = await page.evaluate(
    (plane) => {
      const h = (window as unknown as { __sketchStudio: { project(p: V3): { x: number; y: number }; pickCanvas(x: number, y: number): { kind: string; featureId?: string } | null } }).__sketchStudio;
      const canvas = document.querySelector('[data-testid="viewport-canvas"]') as HTMLElement | null;
      if (!canvas) return null;
      const r = canvas.getBoundingClientRect();
      for (let a = -40; a <= 40; a += 10) {
        for (let b = -40; b <= 40; b += 10) {
          const p: V3 = [plane.origin[0] + a * plane.u[0] + b * plane.v[0], plane.origin[1] + a * plane.u[1] + b * plane.v[1], plane.origin[2] + a * plane.u[2] + b * plane.v[2]];
          // Not within 5 mm of an origin plane: where two planes meet, their picks tie at one depth, and the pick is a coin toss.
          if (Math.abs(p[0]) < 5 || Math.abs(p[1]) < 5 || Math.abs(p[2]) < 5) continue;
          const c = h.project(p);
          if (c.x < 0 || c.y < 0 || c.x > r.width || c.y > r.height) continue;
          const el = document.elementFromPoint(r.left + c.x, r.top + c.y);
          if (el !== canvas) continue;
          const item = h.pickCanvas(c.x, c.y);
          if (item && item.kind === 'offsetPlane') return { x: r.left + c.x, y: r.top + c.y };
        }
      }
      return null;
    },
    plane,
  );
  if (!hit) throw new Error('no free point of the plane is in the view');
  await page.mouse.move(hit.x, hit.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** Opens the plane dialog with the Angle method. */
async function newAnglePlane(page: Page): Promise<void> {
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-method-angle').click();
}

test('mirror in an offset plane picked in the view: a whole part at z = 20 copies to z 30..40, 2 x (36000 - H) = 65716.81 mm3', async ({ page }) => {
  // Plane 1 is 20 mm above Top (z = 20). The copy of the block lies on z 30..40: two separate bodies.
  const errors = await open(page);
  await hole(page);
  await page.getByTestId('new-plane').click();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await pressTool(page, 'new-mirror');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('field-whole').check();
  await page.getByTestId('field-join').uncheck();
  await page.getByTestId('field-plane').selectOption('face');
  await page.getByTestId('plane-pick-start').click();
  await settleCamera(page);
  // The copy lies apart from the block, so it is not joined (the dialog says a mirror that is not joined makes a new part).
  // A point on Plane 1 inside the canvas and clear of the block: no body is under it, so the plane is the pick.
  await clickPlaneInView(page, { origin: [0, 0, 20], u: [1, 0, 0], v: [0, 1, 0] });
  await expect(page.getByTestId('field-plane')).toHaveValue('referencePlane');
  await expect(dialog.getByText('Preview builds. Press OK to apply.')).toBeVisible();
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectTotal(page, 2 * (BLOCK_VOLUME - H));
  expect(await bodyVolumes(page)).toHaveLength(2);
  const z = (await boundsOf(page)).map((b) => [b.min[2], b.max[2]]).sort((a, b) => a[0]! - b[0]!);
  expect(z[0]![0]).toBeCloseTo(0, 3);
  expect(z[1]![0]).toBeCloseTo(30, 3);
  expect(z[1]![1]).toBeCloseTo(40, 3);
  await saveAndReload(page);
  await expectTotal(page, 2 * (BLOCK_VOLUME - H));
  expect(errors).toEqual([]);
});

test('an angled plane about the top front edge of the block: origin (0, -30, 10), normal (0, -1, 0); mirrored in it, the whole block joins its copy: 2 x (36000 - H) = 65716.81 mm3', async ({ page }) => {
  // The edge runs along X at y = -30, z = 10. Turning Top by 90 degrees about it gives the plane y = -30, the block's front
  // face. The copy of the block lies on y -90..-30, touching the block, so it joins: y -90..30 in one solid.
  const errors = await open(page);
  await hole(page);
  await newAnglePlane(page);
  await page.getByTestId('plane-pick-axis').click();
  await settleCamera(page);
  await clickWorld(page, [0, -30, 10]);
  await expect(page.getByTestId('plane-pick-axis')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('plane-axis')).toHaveValue('picked');
  await page.getByTestId('plane-angle').fill('90 deg');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => (await frameOf(page, 'Plane 1'))?.normal[1] ?? 0).toBeCloseTo(-1, 4);
  const f = (await frameOf(page, 'Plane 1'))!;
  expect(f.origin[0]).toBeCloseTo(0, 4);
  expect(f.origin[1]).toBeCloseTo(-30, 4);
  expect(f.origin[2]).toBeCloseTo(10, 4);
  expect(f.normal[0]).toBeCloseTo(0, 4);
  expect(f.normal[2]).toBeCloseTo(0, 4);

  await pressTool(page, 'new-mirror');
  const dialog = page.getByTestId('feature-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('field-whole').check();
  // Choosing Face arms the pick for the plane, so the button is already pressed. A press on it now would switch the pick off.
  await page.getByTestId('field-plane').selectOption('face');
  await expect(page.getByTestId('plane-pick-start')).toHaveAttribute('aria-pressed', 'true');
  await settleCamera(page);
  await clickPlaneInView(page, { origin: [0, -30, 30], u: [1, 0, 0], v: [0, 0, 1] });
  await expect(page.getByTestId('field-plane')).toHaveValue('referencePlane');
  await expect(dialog.getByText('Preview builds. Press OK to apply.')).toBeVisible();
  await page.getByTestId('dialog-ok').click();
  await expect(dialog).toHaveCount(0);
  await waitIdle(page);
  await expectTotal(page, 2 * (BLOCK_VOLUME - H));
  const b = await boundsOf(page);
  expect(b).toHaveLength(1);
  expect(b[0]!.min[1]).toBeCloseTo(-90, 3);
  expect(b[0]!.max[1]).toBeCloseTo(30, 3);
  await saveAndReload(page);
  await expectTotal(page, 2 * (BLOCK_VOLUME - H));
  expect(errors).toEqual([]);
});

test('an angled plane about the wall of a 20 mm hole: from Front, 90 degrees about the hole axis: origin (-16, 0, 0), normal along X', async ({ page }) => {
  // The hole axis is the line x = -16, y = 0. Front has normal (0, -1, 0); turning it 90 degrees about Z gives normal
  // (+-1, 0, 0). The plane contains the axis, and its origin is the axis point nearest the Front origin: (-16, 0, 0).
  const errors = await open(page);
  await hole(page);
  await newAnglePlane(page);
  await page.getByTestId('plane-base').selectOption('origin:XZ');
  await page.getByTestId('plane-pick-axis').click();
  await settleCamera(page);
  // In axis picking the hole's top circle is also an axis, and from this view it lies over the wall: either is the hole.
  const wall = await visibleWall(page, -16, 0, 10, [5], ['face', 'edge']);
  await clickWorld(page, wall);
  await expect(page.getByTestId('plane-axis')).toHaveValue('picked');
  await page.getByTestId('plane-angle').fill('90 deg');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => Math.abs((await frameOf(page, 'Plane 1'))?.normal[0] ?? 0)).toBeCloseTo(1, 4);
  const f = (await frameOf(page, 'Plane 1'))!;
  expect(f.origin[0]).toBeCloseTo(-16, 4);
  expect(f.origin[1]).toBeCloseTo(0, 4);
  expect(f.origin[2]).toBeCloseTo(0, 4);
  expect(f.normal[1]).toBeCloseTo(0, 4);
  expect(f.normal[2]).toBeCloseTo(0, 4);
  await saveAndReload(page);
  await expect.poll(async () => Math.abs((await frameOf(page, 'Plane 1'))?.normal[0] ?? 0)).toBeCloseTo(1, 4);
  expect(errors).toEqual([]);
});

test('flip turns the plane the other way, with a named angle and a formula: reopening shows the same values, and a second flip gives the first plane', async ({ page }) => {
  // Top turned 45 degrees about X: normal (0, -S, S). Flipped it is (0, S, S). A named angle tilt = 30 deg + 15 deg
  // (= 45 deg) gives the same normal, and flipping it gives (0, S, S) again.
  const errors = await open(page);
  await newAnglePlane(page);
  await page.getByTestId('plane-axis').selectOption('origin:X');
  await page.getByTestId('plane-angle').fill('45 deg');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => (await frameOf(page, 'Plane 1'))?.normal[1] ?? 0).toBeCloseTo(-S, 4);

  // A named angle: a parameter tilt = 30 deg + 15 deg, then the plane uses it, flipped.
  await page.getByTestId('param-add-toggle').click();
  await page.getByTestId('param-new-name').fill('tilt');
  await page.getByTestId('param-new-kind').selectOption('angle');
  await page.getByTestId('param-new-expr').fill('30 deg + 15 deg');
  await page.getByTestId('param-add').click();
  await page.getByRole('button', { name: 'Plane 1', exact: true }).dblclick();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await page.getByTestId('plane-angle').fill('tilt');
  await expect.poll(async () => (await frameOf(page, 'Plane 1'))?.normal[1] ?? 0).toBeCloseTo(-S, 4);
  await page.getByTestId('plane-flip').check();
  await expect(page.getByTestId('plane-angle')).toHaveValue('tilt');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => (await frameOf(page, 'Plane 1'))?.normal[1] ?? 0).toBeCloseTo(S, 4);

  // Reopen: the flip and the named angle are still there, and the normal is the flipped one.
  await saveAndReload(page);
  await expect.poll(async () => (await frameOf(page, 'Plane 1'))?.normal[1] ?? 0).toBeCloseTo(S, 4);
  await page.getByRole('button', { name: 'Plane 1', exact: true }).dblclick();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await expect(page.getByTestId('plane-flip')).toBeChecked();
  await expect(page.getByTestId('plane-angle')).toHaveValue('tilt');
  // A second flip gives the first plane again.
  await page.getByTestId('plane-flip').uncheck();
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => (await frameOf(page, 'Plane 1'))?.normal[1] ?? 0).toBeCloseTo(-S, 4);
  expect(errors).toEqual([]);
});

test('a plane whose edge axis sits on a suppressed block says so in words, and another axis repairs it', async ({ page }) => {
  const errors = await open(page);
  await makeBlock(page);
  await newAnglePlane(page);
  await page.getByTestId('plane-pick-axis').click();
  await settleCamera(page);
  await clickWorld(page, [0, -30, 10]);
  await expect(page.getByTestId('plane-axis')).toHaveValue('picked');
  await page.getByTestId('plane-angle').fill('45 deg');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);

  // The block's extrude is suppressed: the edge is no longer in the model.
  await page.getByRole('button', { name: 'Suppress Extrude 1', exact: true }).click();
  await waitIdle(page);
  await page.getByRole('button', { name: 'Plane 1', exact: true }).dblclick();
  await expect(page.getByTestId('plane-dialog')).toBeVisible();
  await expect(page.getByTestId('plane-dialog').getByText(/Blocked by Extrude 1/)).toBeVisible();

  // Another axis repairs the plane: the origin X axis.
  await page.getByTestId('plane-axis').selectOption('origin:X');
  await expect(page.getByTestId('plane-dialog').getByText(/Blocked by Extrude 1/)).toHaveCount(0);
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await expect.poll(async () => (await frameOf(page, 'Plane 1'))?.normal[1] ?? 0).toBeCloseTo(-S, 4);
  expect(errors).toEqual([]);
});

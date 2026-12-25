// P7-03 at 1280 x 800 with real mouse clicks: a bolt and a nut, each with a real thread.
// The bolt is a rod of diameter 6 mm (circle radius 3 about (0, 0)) extruded 12 mm. Its real M6x1 external groove, with the
// 0.2 mm clearance Real proposes (the whole profile moved in by 0.1 mm), leaves 252.904 mm3 (the 30-degree formula in packages/kernel/test/thread-clearance.test.ts).
// The nut is a cylinder of radius 5 about (30, 0) extruded 8 mm, with a 5.117 mm through hole and a real internal thread on it.
// A real internal thread needs the minor diameter (4.917 mm) plus the clearance, 0.2 mm, which Real proposes: 5.117 mm. A 4.917 mm
// hole is refused in words that name 5.117 mm. The nut's volume drops by the groove when its thread is cut.
// The whole flow: cut, save, reload, undo the nut's thread, undo the bolt's thread.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickPlane, clickWorld, makePointSketchAt, open, waitIdle } from './pattern-helpers';
import { pressTool } from './support/tools';

test.use({ viewport: { width: 1280, height: 800 } });

type Point = [number, number, number];
interface Hook {
  modelling(): { document: { features: { id: string; name: string; kind: string }[] } };
  project(p: Point): { x: number; y: number };
  pickCanvas(x: number, y: number): { kind: string; key?: string; radius?: number } | null;
}

const BOLT_AFTER_THREAD = 252.904; // 339.292 minus the 30-degree M6x1 groove at 0.2 mm (formula)
const ROD_VOLUME = 339.292;
const NUT_BEFORE_THREAD = 463.8; // 628.32 - pi x 2.5585^2 x 8
// The nut after its real thread: the formula for an 8 mm nut with a 5.117 mm bore and 0.2 mm clearance (the bore and groove moved out by 0.1 mm).
const NUT_AFTER_THREAD = 430.86;

/** A circle drawn on the Top plane with real clicks (centre, then a point on its edge), extruded as a new body. */
async function makeCylinder(page: Page, cx: number, cy: number, r: number, height: string): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('c');
  await clickPlane(page, { x: cx, y: cy });
  await clickPlane(page, { x: cx + r, y: cy });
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

/** A point on the lateral face of a cylinder (the face key contains '/lat:'), found by the same pick the click uses. */
async function lateralPoint(page: Page, cx: number, cy: number, r: number, zs: number[]): Promise<Point> {
  const found = await page.evaluate(
    ({ cx, cy, r, zs }) => {
      const hook = (window as unknown as { __sketchStudio: Hook }).__sketchStudio;
      for (const z of zs) {
        for (let deg = 0; deg < 360; deg += 10) {
          const a = (deg * Math.PI) / 180;
          const p: Point = [cx + r * Math.cos(a), cy + r * Math.sin(a), z];
          const c = hook.project(p);
          const item = hook.pickCanvas(c.x, c.y);
          if (item && item.kind === 'face' && item.key && item.key.includes('/lat:')) return p;
        }
      }
      return null;
    },
    { cx, cy, r, zs },
  );
  if (!found) throw new Error('no visible lateral point on the cylinder');
  return found;
}

async function holeId(page: Page): Promise<string> {
  return page.evaluate(() => {
    const m = (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling();
    return m.document.features.filter((f) => f.kind === 'hole').at(-1)!.id;
  });
}

async function expectSortedVolumes(page: Page, expected: number[], tolerance = 0.01): Promise<void> {
  await expect
    .poll(async () => {
      const v = (await bodyVolumes(page)).sort((a, b) => a - b);
      if (v.length !== expected.length) return 'count';
      return v.every((x, i) => Math.abs(x - expected[i]!) / expected[i]! < tolerance);
    })
    .toBe(true);
}

test('a bolt and a nut, each with a real thread: cut, saved, reloaded, undone', async ({ page }) => {
  // Two real cuts, a save and a reload: about a minute on this machine, so this test has more time than the default.
  test.setTimeout(240_000);
  const errors = await open(page);

  // The bolt: a rod of diameter 6 mm, 12 mm long.
  await makeCylinder(page, 0, 0, 3, '12 mm');
  await expectSortedVolumes(page, [ROD_VOLUME]);

  // The nut: a 10 mm cylinder, 8 mm high, with a point at its centre for the hole, and a 5.117 mm hole (minor diameter plus clearance).
  await makeCylinder(page, 30, 0, 5, '8 mm');
  await makePointSketchAt(page, [[30, 0]]);
  // The hole is drilled into the nut: its body is chosen by name, since the first body (the bolt) does not reach x = 30.
  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  await expect(page.getByTestId('hole-points-count')).toHaveText('(1 picked)');
  await page.getByTestId('field-diameter').fill('5.117 mm');
  await page.getByTestId('field-hole-target').selectOption({ label: 'Extrude 2' });
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
  await expectSortedVolumes(page, [ROD_VOLUME, NUT_BEFORE_THREAD], 0.02);

  // The bolt's thread: a click on its side picks the face, the size is M6, and Real proposes its 0.2 mm clearance.
  await pressTool(page, 'new-thread');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('feature-dialog')).toHaveAttribute('data-kind', 'thread');
  await settleCamera(page);
  await clickWorld(page, await lateralPoint(page, 0, 0, 3, [6, 4, 8]));
  await expect(page.getByTestId('thread-subject')).toContainText('Face');
  await page.getByTestId('field-thread-real').check();
  await expect(page.getByTestId('field-thread-clearance')).toHaveValue('0.2 mm');
  await page.getByTestId('dialog-ok').click();
  // A real cut takes a few seconds on this machine (the dialog stays up while it runs).
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  await expectSortedVolumes(page, [BOLT_AFTER_THREAD, NUT_BEFORE_THREAD], 0.01);

  // The nut's thread: a hole, the whole length, real.
  await pressTool(page, 'new-thread');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId(`thread-hole-${await holeId(page)}`).click();
  await page.getByTestId('field-thread-full').check();
  await page.getByTestId('field-thread-real').check();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  const afterNut = (await bodyVolumes(page)).sort((a, b) => a - b);
  expect(afterNut[0]).toBeGreaterThan(BOLT_AFTER_THREAD * 0.99);
  expect(afterNut[0]).toBeLessThan(BOLT_AFTER_THREAD * 1.01);
  expect(Math.abs(afterNut[1]! - NUT_AFTER_THREAD) / NUT_AFTER_THREAD).toBeLessThan(0.01);
  const withNut = afterNut;

  // Undo at once, one step each: the nut's thread goes, then the bolt's; redo brings both back exactly.
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expectSortedVolumes(page, [BOLT_AFTER_THREAD, NUT_BEFORE_THREAD], 0.01);
  await page.getByTestId('undo-button').click();
  await waitIdle(page);
  await expectSortedVolumes(page, [ROD_VOLUME, NUT_BEFORE_THREAD], 0.01);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  await expectSortedVolumes(page, [BOLT_AFTER_THREAD, NUT_BEFORE_THREAD], 0.01);
  await page.getByTestId('redo-button').click();
  await waitIdle(page);
  await expect.poll(async () => (await bodyVolumes(page)).sort((a, b) => a - b).map((v) => Math.round(v * 100))).toEqual(withNut.map((v) => Math.round(v * 100)));

  // Saved, and the same after a reload. Undo history is not kept across a reload, so the undo steps are taken before the save.
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  // The reopened document rebuilds both real cuts before it says Saved.
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 60_000 });
  await expect.poll(async () => (await bodyVolumes(page)).sort((a, b) => a - b).map((v) => Math.round(v * 100))).toEqual(withNut.map((v) => Math.round(v * 100)));

  expect(errors.filter((e) => !/favicon|GL Driver/.test(e))).toEqual([]);
});

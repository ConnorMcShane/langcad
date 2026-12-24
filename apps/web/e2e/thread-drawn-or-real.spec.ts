// P7-03b at 1280 x 800 with real clicks: what the view and the export dialog show for threads.
// A drawn thread draws its helix line on the view (one line of 289 points for 12 mm at 1 mm pitch) and leaves the solid as it
// is; the export dialog says in one line that a drawn thread is not in the file. A real thread draws no line and the export
// dialog says nothing about threads.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickPlane, clickWorld, open, waitIdle } from './pattern-helpers';
import { pressTool } from './support/tools';

test.use({ viewport: { width: 1280, height: 800 } });

type Point = [number, number, number];
interface Hook {
  project(p: Point): { x: number; y: number };
  pickCanvas(x: number, y: number): { kind: string; key?: string } | null;
  drawnThreads(): { name: string; points: number; inScene: boolean }[];
}

const ROD_VOLUME = 339.292;

/** A circle of radius 3 about (0, 0) on the Top plane, extruded 12 mm as a new body: the rod. */
async function makeRod(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 0 });
  await clickPlane(page, { x: 3, y: 0 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('12 mm');
  await page.getByTestId('dialog-ok').click();
  // A real cut takes a few seconds on this machine (the dialog stays up while it runs); a drawn one closes at once.
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
}

/** A point on the rod's lateral face, found by the same pick a click uses. */
async function lateralPoint(page: Page): Promise<Point> {
  const found = await page.evaluate(() => {
    const hook = (window as unknown as { __sketchStudio: Hook }).__sketchStudio;
    for (const z of [6, 4, 8]) {
      for (let deg = 0; deg < 360; deg += 10) {
        const a = (deg * Math.PI) / 180;
        const p: Point = [3 * Math.cos(a), 3 * Math.sin(a), z];
        const c = hook.project(p);
        const item = hook.pickCanvas(c.x, c.y);
        if (item && item.kind === 'face' && item.key && item.key.includes('/lat:')) return p;
      }
    }
    return null;
  });
  if (!found) throw new Error('no visible lateral point on the rod');
  return found;
}

/** Opens the thread dialog, picks the rod's side, and presses OK with the representation the caller chose. */
async function addThread(page: Page, representation: 'drawn' | 'real'): Promise<void> {
  await pressTool(page, 'new-thread');
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  await clickWorld(page, await lateralPoint(page));
  await expect(page.getByTestId('thread-subject')).toContainText('Face');
  await page.getByTestId(representation === 'drawn' ? 'field-thread-drawn' : 'field-thread-real').check();
  await page.getByTestId('dialog-ok').click();
  // A real cut takes a few seconds on this machine (the dialog stays up while it runs); a drawn one closes at once.
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
}

/** The export dialog's note about drawn threads: its text, or null when the dialog shows none. */
async function exportNote(page: Page): Promise<string | null> {
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  const note = page.getByTestId('export-drawn-thread-note');
  const text = (await note.count()) === 0 ? null : await note.innerText();
  await page.getByTestId('export-close').click();
  await expect(page.getByTestId('export-dialog')).toHaveCount(0);
  return text;
}

test('a drawn thread: its helix line is on the view, the solid stays, and the export dialog says the thread is not in the file', async ({ page }) => {
  const errors = await open(page);
  await makeRod(page);
  await addThread(page, 'drawn');

  // The line is a scene object of the view: one line for the thread, 12 turns at 24 points plus the start, in the scene.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.drawnThreads().map((l) => ({ points: l.points, inScene: l.inScene, named: l.name.startsWith('thread ') }))))
    .toEqual([{ points: 289, inScene: true, named: true }]);
  // A drawn thread leaves the solid as it is.
  // The display mesh is tessellated, so its volume is within 1 % of the exact cylinder.
  await expect.poll(async () => Math.abs((await bodyVolumes(page))[0]! - ROD_VOLUME) / ROD_VOLUME < 0.01).toBe(true);

  expect(await exportNote(page)).toMatch(/A drawn thread is not in the file: the solid is exported as it is\./);
  expect(errors.filter((e) => !/favicon|GL Driver/.test(e))).toEqual([]);
});

test('a real thread: no line is drawn, the cut body is the formula value, and the export dialog says nothing about threads', async ({ page }) => {
  const errors = await open(page);
  await makeRod(page);
  await addThread(page, 'real');

  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.drawnThreads()))
    .toEqual([]);
  // The clearance proposed for Real (0.2 mm) moves the whole profile in by 0.1 mm. The formula value for the 30-degree
  // M6x1 at 0.2 mm (packages/kernel/test/thread-clearance.test.ts, the externalFlank formula): 252.904 mm3.
  await expect.poll(async () => Math.abs((await bodyVolumes(page))[0]! - 252.904) / 252.904 < 0.01, { timeout: 30_000 }).toBe(true);

  expect(await exportNote(page)).toBeNull();
  expect(errors.filter((e) => !/favicon|GL Driver/.test(e))).toEqual([]);
});

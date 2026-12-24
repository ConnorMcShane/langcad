// Shared helpers for the pattern browser specs (P4-02). Real mouse clicks; volumes are read from the body on screen.

import { expect, type ConsoleMessage, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';

export type Pt = { x: number; y: number };
export interface StudioHook {
  viewport(): { animating: boolean };
  bodies(): Record<string, { volume: number; bounds: { min: number[]; max: number[] } }>;
  project(p: [number, number, number]): Pt;
  modelling(): { status: string; busy: boolean; document: { features: { id: string; name: string; kind: string }[] }; canUndo: boolean; canRedo: boolean };
}
export interface SketchModeHook {
  planeToPixel(p: Pt): Pt | null;
}
export interface LocalWindow {
  __sketchStudio: StudioHook;
  __sketchMode: SketchModeHook;
}

export const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/p402/';

/** The block: 60 x 60 mm, 10 mm high. A ring of eight holes fits inside it. */
export const BLOCK_VOLUME = 60 * 60 * 10;
/** The volume one M5 normal hole (5.5 mm, the clearance) takes out of 10 mm: pi d^2 t / 4. */
export const HOLE_VOLUME = (Math.PI * 5.5 * 5.5 * 10) / 4;
/** A blind 12 mm hole, 3 mm deep from the top: pi x 6^2 x 3 mm3. The depth keeps its floor in view from the default camera. */
export const BLIND_12_VOLUME = Math.PI * 6 * 6 * 3;

export async function open(page: Page, theme: 'dark' | 'light' = 'dark'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((t) => {
    if (!window.sessionStorage.getItem('patterns-1280-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
      window.sessionStorage.setItem('patterns-1280-init', '1');
    }
  }, theme);
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  return errors;
}

export async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** A click on a world point: the canvas position plus the canvas's place in the page. */
export async function clickWorld(page: Page, p: [number, number, number]): Promise<void> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  const c = await page.evaluate((q) => (window as unknown as LocalWindow).__sketchStudio.project(q), p);
  await page.mouse.move(box.x + c.x, box.y + c.y);
  await page.mouse.down();
  await page.mouse.up();
}

export async function bodyVolumes(page: Page): Promise<number[]> {
  return page.evaluate(() => Object.values((window as unknown as LocalWindow).__sketchStudio.bodies()).map((b) => b.volume));
}

/** The body's volume is read from its mesh, so it is compared within 0.1 %, as the holes spec does. */
export async function expectVolume(page: Page, expected: number): Promise<void> {
  // The volume is read until the rebuild has settled: a slow machine can finish a count or spacing edit after the
  // default poll limit, and the read before that is the previous solid. The tolerance (0.1 %) is unchanged.
  await expect
    .poll(
      async () => {
        const v = (await bodyVolumes(page))[0] ?? 0;
        return Math.abs(v - expected) / expected;
      },
      { timeout: 20_000 },
    )
    .toBeLessThan(0.001);
}

export async function waitIdle(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as LocalWindow).__sketchStudio.modelling().busy)).toBe(false);
}

/** A 60 x 60 mm block from a rectangle on the Top plane, extruded 10 mm with real clicks. */
export async function makeBlock(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -30 });
  await clickPlane(page, { x: 30, y: 30 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
  await page.getByTestId('new-extrude').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('10 mm');
  await page.getByTestId('dialog-ok').click();
  // The dialog closes when the kernel has built the preview and committed it: under load that can take longer than 5 s.
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  await expect.poll(() => bodyVolumes(page).then((v) => v.length)).toBe(1);
}

/** One point at (-12, -4) on the Top plane, drawn with the Point tool. */
export async function makePointSketch(page: Page): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('p');
  await clickPlane(page, { x: -12, y: -4 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

/** One M5 normal hole at the point, from the 3D view, then the dialog closes. */
export async function makeHole(page: Page): Promise<void> {
  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  if ((await page.getByTestId('hole-points-count').textContent())?.includes('(0 picked)')) await clickWorld(page, [-12, -4, 0]);
  await expect(page.getByTestId('hole-points-count')).toHaveText('(1 picked)');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}


/** Points at the given (x, y) on the Top plane, drawn with the Point tool. */
export async function makePointSketchAt(page: Page, points: [number, number][]): Promise<void> {
  await page.getByTestId('sketch-start').click();
  await page.getByTestId('tree-plane-xy').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await settleCamera(page);
  await page.keyboard.press('p');
  for (const [x, y] of points) await clickPlane(page, { x, y });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-box')).toHaveCount(0);
}

/**
 * One hole at a sketch point, picked in the view. With a diameter it is a custom diameter; with a blind depth it stops at
 * that depth from the top, 10 mm down, and otherwise it goes through.
 */
export async function holeAt(page: Page, p: [number, number, number], opts: { diameter?: string; blindDepth?: string } = {}): Promise<void> {
  await page.getByTestId('new-hole').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  // A new hole starts with the points of the sketch just finished, picked: a click on a picked point would remove it.
  if ((await page.getByTestId('hole-points-count').textContent())?.includes('(0 picked)')) await clickWorld(page, p);
  await expect(page.getByTestId('hole-points-count')).toHaveText('(1 picked)');
  if (opts.diameter) await page.getByTestId('field-diameter').fill(opts.diameter);
  if (opts.blindDepth) {
    await page.getByTestId('field-hole-depth').selectOption('blind');
    await page.getByTestId('field-hole-depth-value').fill(opts.blindDepth);
  }
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  await waitIdle(page);
}

/**
 * A point on the wall of a hole, found by the same pick the click uses: the first visible wall point of a circle about
 * (cx, cy) with radius r, at one of the heights z. Returns the world point the test then clicks. By default the pick must be
 * the wall face; a test whose tool also takes the hole's circular edge (where the wall meets the top face, which is the
 * nearer surface from a view looking down the hole) passes ['face', 'edge'].
 */
export async function visibleWall(
  page: Page,
  cx: number,
  cy: number,
  r: number,
  zs: number[],
  kinds: readonly ('face' | 'edge')[] = ['face'],
): Promise<[number, number, number]> {
  // A body can be picked only once its pick index is built, in a worker, a moment after the body appears: until then no
  // face can be hit. The wall is looked for again until it can be picked, as a user would find it once the model is shown.
  let found: [number, number, number] | null = null;
  await expect
    .poll(async () => {
      found = await findWall(page, cx, cy, r, zs, kinds);
      return found !== null;
    }, { message: 'a visible wall point of the hole', timeout: 10_000 })
    .toBe(true);
  return found!;
}

async function findWall(
  page: Page,
  cx: number,
  cy: number,
  r: number,
  zs: number[],
  kinds: readonly ('face' | 'edge')[],
): Promise<[number, number, number] | null> {
  return page.evaluate(
    ({ cx, cy, r, zs, kinds }) => {
      const hook = (window as unknown as LocalWindow).__sketchStudio as unknown as {
        project(p: [number, number, number]): { x: number; y: number };
        pickCanvas(x: number, y: number): { kind: string; key?: string } | null;
      };
      for (const z of zs) {
        for (let deg = 0; deg < 360; deg += 10) {
          const a = (deg * Math.PI) / 180;
          const p: [number, number, number] = [cx + r * Math.cos(a), cy + r * Math.sin(a), z];
          const c = hook.project(p);
          const item = hook.pickCanvas(c.x, c.y);
          if (item && (kinds as string[]).includes(item.kind) && item.key && item.key.includes('/wall')) return p;
        }
      }
      return null;
    },
    { cx, cy, r, zs, kinds: [...kinds] },
  );
}

/** Clicks a point of a face, once that face can be picked there. The point must be in view. */
export async function clickFace(page: Page, spot: [number, number, number]): Promise<void> {
  await expect.poll(() => page.evaluate((p) => {
    const hook = (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number }; pickCanvas(x: number, y: number): { kind: string } | null } }).__sketchStudio;
    const c = hook.project(p);
    return hook.pickCanvas(c.x, c.y)?.kind;
  }, spot)).toBe('face');
  await clickWorld(page, spot);
}

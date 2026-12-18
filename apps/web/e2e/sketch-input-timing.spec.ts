// P3-09: no input is lost in a sketch when the page is slow. A size placed by a click and then typed into at once must
// be created. The page is slowed on purpose (CPU throttling, and a main-thread block held back between events). Every
// key and pointer event is logged with the state it met, so a loss shows which event was ignored and why.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test-results/sketch-input-timing';
type Pt = { x: number; y: number };

interface SketchModeHook {
  snapshot(): { entities: { id: string; kind: string }[]; constraints: { id: string; constraint: { kind: string } }[] } | null;
  planeToPixel(p: Pt): Pt | null;
  tool(): string;
}
type HookWindow = { __sketchMode: SketchModeHook; __inputLog: string[] };
/** The viewport's debug snapshot: `animating` is true while a camera turn runs. */
type SketchStudioWindow = { __sketchStudio: { viewport(): { animating: boolean } } };

/** Slowdown from the environment: CPU rate for CDP throttling, and a main-thread block (ms) between the steps. */
const CPU_RATE = Number(process.env.SKETCH_CPU_RATE ?? 4);
const BLOCK_MS = Number(process.env.SKETCH_BLOCK_MS ?? 400);

/**
 * Waits until the camera has finished the turn that Sketch start begins. Pixels from planeToPixel are only right for the
 * view that is drawn; a press made during the turn is placed on the final view, so the corner lands off the pixel the
 * test aimed at, and the edge a later pick needs is not where the test expects it.
 */
async function settleCamera(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as SketchStudioWindow).__sketchStudio.viewport().animating))
    .toBe(false);
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('sketch-input-timing-init')) {
      window.localStorage.clear();
      window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      window.sessionStorage.setItem('sketch-input-timing-init', '1');
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sketch-start')).toBeEnabled();
  mkdirSync(SHOTS, { recursive: true });
  return errors;
}

/** Logs each key and pointer event, with the tool, the stage of the value box and the focused element. */
async function installLog(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as HookWindow & { __inputLog: string[] };
    w.__inputLog = [];
    const state = () => {
      const box = document.querySelector('[data-testid="sketch-dimension-input"]') as HTMLInputElement | null;
      const active = document.activeElement as HTMLElement | null;
      const mode = (window as unknown as { __sketchMode?: SketchModeHook }).__sketchMode;
      return `tool=${mode?.tool() ?? '?'} box=${box ? 'y' : 'n'} value=${box ? JSON.stringify(box.value) : ''} focus=${active?.tagName}${active?.dataset?.testid ? '#' + active.dataset.testid : ''}`;
    };
    const t0 = performance.now();
    for (const type of ['keydown', 'pointerdown', 'pointerup', 'click', 'dblclick']) {
      window.addEventListener(type, (e) => {
        const key = type === 'keydown' ? (e as KeyboardEvent).key : '';
        w.__inputLog.push(`${(performance.now() - t0).toFixed(0)}ms ${type}${key ? ' ' + key : ''} ${state()}${e.defaultPrevented ? ' prevented' : ''}`);
      }, true);
    }
  });
}

/** The main thread is busy for `ms`: the events that come next wait behind it, as they do on a slow machine. */
async function block(page: Page, ms: number): Promise<void> {
  if (ms <= 0) return;
  await page.evaluate((m) => {
    const t = performance.now();
    while (performance.now() - t < m) {
      /* busy */
    }
  }, ms);
}

async function planePx(page: Page, p: Pt): Promise<Pt> {
  const px = await page.evaluate((q) => (window as unknown as HookWindow).__sketchMode.planeToPixel(q), p);
  if (!px) throw new Error('the sketch is not open');
  return px;
}

async function clickPlane(page: Page, p: Pt): Promise<void> {
  const px = await planePx(page, p);
  await page.mouse.move(px.x, px.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** The stored expressions of the sizes (distances, radii, diameters, angles), in order. */
async function sizes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const s = (window as unknown as HookWindow).__sketchMode.snapshot();
    return (s?.constraints ?? [])
      .filter((c) => /Distance|radius|diameter|angle/.test(c.constraint.kind))
      .map((c) => (c.constraint as { value?: { expr: string } }).value?.expr ?? '');
  });
}

/** The lengths of the entities of one kind: a line's length, or a circle's radius. */
async function lengths(page: Page, kind: 'line' | 'circle'): Promise<number[]> {
  return page.evaluate((k) => {
    const snap = (window as unknown as HookWindow).__sketchMode.snapshot();
    if (!snap) return [];
    const pts = new Map<string, { x: number; y: number }>();
    for (const e of snap.entities as { id: string; kind: string; x?: number; y?: number; start?: string; end?: string; radius?: number }[]) {
      if (e.kind === 'point') pts.set(e.id, { x: e.x ?? 0, y: e.y ?? 0 });
    }
    const out: number[] = [];
    for (const e of snap.entities as { id: string; kind: string; start?: string; end?: string; radius?: number }[]) {
      if (k === 'line' && e.kind === 'line') {
        const a = pts.get(e.start!)!;
        const b = pts.get(e.end!)!;
        out.push(Math.hypot(b.x - a.x, b.y - a.y));
      }
      if (k === 'circle' && e.kind === 'circle') out.push(e.radius ?? 0);
    }
    return out;
  }, kind);
}

/** The width and height of the one rectangle drawn: its extent in x and y. */
async function extents(page: Page): Promise<{ w: number; h: number } | null> {
  return page.evaluate(() => {
    const snap = (window as unknown as HookWindow).__sketchMode.snapshot();
    const pts = (snap?.entities ?? []).filter((e) => e.kind === 'point') as { x?: number; y?: number }[];
    if (pts.length < 4) return null;
    const xs = pts.map((p) => p.x ?? 0);
    const ys = pts.map((p) => p.y ?? 0);
    const r = (v: number) => Math.round(v * 1000) / 1000;
    return { w: r(Math.max(...xs) - Math.min(...xs)), h: r(Math.max(...ys) - Math.min(...ys)) };
  });
}

async function log(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as HookWindow).__inputLog.join('\n'));
}

/**
 * A rectangle, then a height placed by two clicks and typed at once. `gap` is what happens between the placement click
 * and the typing: nothing but the slowdown, or focus leaving the value box.
 */
async function placeAndType(page: Page, gap: 'slow' | 'focus-away'): Promise<void> {
  const errors = await open(page);
  await page.locator('[data-reference-id="plane-xy"]').first().click();
  await page.getByTestId('sketch-start').click();
  await expect(page.getByTestId('sketch-box')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot() !== null)).toBe(true);
  await settleCamera(page);

  await page.keyboard.press('r');
  await clickPlane(page, { x: -30, y: -20 });
  await clickPlane(page, { x: 30, y: 20 });
  await block(page, BLOCK_MS);
  await page.keyboard.press('Escape');
  await block(page, BLOCK_MS);

  await page.keyboard.press('d');
  await clickPlane(page, { x: 0, y: -20 });
  await clickPlane(page, { x: 0, y: -30 });
  if (gap === 'slow') await block(page, BLOCK_MS);
  else await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.type('60');
  await page.keyboard.press('Enter');

  // The typed 60 is stored once, as 60 mm: a lost key would leave none, and a doubled one would read 6060 mm.
  const created = await expect
    .poll(async () => (await sizes(page)).length, { timeout: 15000 })
    .toBe(1)
    .then(() => true)
    .catch(() => false);
  if (!created) console.log(`LOST-SIZE (${gap})\n${await log(page)}`);
  expect(created, `the typed size was created (${gap})`).toBe(true);
  expect(await sizes(page)).toEqual(['60 mm']);
  expect(errors).toEqual([]);
}

test.describe('a size placed and typed at once is never lost', () => {
  test.beforeEach(async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
    await installLog(page);
  });

  test('the page is slow between the placement and the typing: the size is created', async ({ page }) => {
    test.setTimeout(120000);
    await placeAndType(page, 'slow');
  });

  test('focus leaves the value box between the placement and the typing: the size is still created', async ({ page }) => {
    test.setTimeout(120000);
    await placeAndType(page, 'focus-away');
  });

  // The line, circle and rectangle tools take typed numbers through the sketch itself: a number typed after the first
  // click, with the page slow, must give the drawn size.
  test('a line typed to 25 mm after its first point, with the page slow: the line is 25 mm', async ({ page }) => {
    test.setTimeout(120000);
    await open(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot() !== null)).toBe(true);
    await settleCamera(page);
    await page.keyboard.press('l');
    await clickPlane(page, { x: -30, y: -20 });
    await block(page, BLOCK_MS);
    await page.keyboard.type('25');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await lengths(page, 'line'))[0] ?? 0, { timeout: 15000 }).toBeCloseTo(25, 2);
  });

  test('a circle typed to radius 5 after its centre, with the page slow: the circle has radius 5', async ({ page }) => {
    test.setTimeout(120000);
    await open(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot() !== null)).toBe(true);
    await settleCamera(page);
    await page.keyboard.press('c');
    await clickPlane(page, { x: 0, y: 0 });
    await block(page, BLOCK_MS);
    await page.keyboard.type('5');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await lengths(page, 'circle'))[0] ?? 0, { timeout: 15000 }).toBeCloseTo(5, 2);
  });

  test('a rectangle typed 40 by 20 after its first corner, with the page slow: the rectangle is 40 by 20', async ({ page }) => {
    test.setTimeout(120000);
    await open(page);
    await page.locator('[data-reference-id="plane-xy"]').first().click();
    await page.getByTestId('sketch-start').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as HookWindow).__sketchMode.snapshot() !== null)).toBe(true);
    await settleCamera(page);
    await page.keyboard.press('r');
    await clickPlane(page, { x: -30, y: -20 });
    await block(page, BLOCK_MS);
    await page.keyboard.type('40');
    await page.keyboard.press('Tab');
    await page.keyboard.type('20');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await extents(page))).toEqual({ w: 40, h: 20 });
  });
});

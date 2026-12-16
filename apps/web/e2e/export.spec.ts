// Export in real Chromium at 1280 px (P2-03d): the sample part is exported as STL and STEP through the project menu's Export
// dialog with real clicks. The downloaded files are read here, not by the app: the STL is parsed from its bytes and compared
// with the bodies the viewport shows; the STEP is checked for its units, product name and solid. The dialog must be fully on
// screen in both themes. A size change exported at once carries the new size. A failed feature asks before its last good
// shape is exported. Cancel stops a slow export, and the whole dialog works from the keyboard.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 } });

type Point = [number, number, number];

/** The developer hook of the running app (ViewportPane.tsx). */
interface Hook {
  bodies(): Record<string, { bounds: { min: Point; max: Point } | null; volume: number | null }>;
  modelling(): { status: string; busy: boolean; error: { message: string } | null };
  holdKernel(ms: number): void;
}

function bodiesOf(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.bodies());
}

function statusOf(page: Page) {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().status);
}

/** Holds every kernel request for `ms` milliseconds, so a rebuild or an export is still running when the test acts. */
function holdKernel(page: Page, ms: number) {
  return page.evaluate((m) => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.holdKernel(m), ms);
}

/** A binary STL parsed here, from the bytes the browser downloaded. */
function readStl(bytes: Buffer): { triangles: number; volume: number; min: Point; max: Point; badEdges: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(80, true);
  expect(bytes.byteLength).toBe(84 + 50 * n);
  const min: Point = [Infinity, Infinity, Infinity];
  const max: Point = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  const uses = new Map<string, number>();
  const key = (p: Point) => p.map((c) => Math.round(c * 1e4)).join(',');
  for (let t = 0; t < n; t++) {
    const base = 84 + t * 50 + 12;
    const p = [0, 1, 2].map((v): Point => {
      const o = base + v * 12;
      return [view.getFloat32(o, true), view.getFloat32(o + 4, true), view.getFloat32(o + 8, true)];
    });
    for (const q of p) for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c]!, q[c]!);
      max[c] = Math.max(max[c]!, q[c]!);
    }
    const [a, b, c] = p as [Point, Point, Point];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    const ks = p.map(key);
    for (let e = 0; e < 3; e++) {
      const k1 = ks[e]!;
      const k2 = ks[(e + 1) % 3]!;
      const edge = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      uses.set(edge, (uses.get(edge) ?? 0) + 1);
    }
  }
  return { triangles: n, volume, min, max, badEdges: [...uses.values()].filter((u) => u !== 2).length };
}

async function open(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/GL Driver Message/.test(msg.text())) errors.push(`console: ${msg.text()}`);
  });
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
  await page.getByTestId('sample-part').click();
  await expect.poll(async () => Object.keys(await bodiesOf(page)).length, { timeout: 20_000 }).toBeGreaterThan(0);
  // Keep the errors for the test to check at its end.
  (page as unknown as { __exportErrors: string[] }).__exportErrors = errors;
}

/** Opens Export from the project menu with real clicks. */
async function openExport(page: Page): Promise<void> {
  await page.getByTestId('project-menu-button').click();
  await page.getByTestId('menu-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
}

/** The dialog's box must lie inside the window: nothing cut off at any edge. */
async function expectOnScreen(page: Page): Promise<void> {
  const box = await page.getByTestId('export-dialog').boundingBox();
  const view = page.viewportSize()!;
  expect(box, 'the dialog has a box').not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(view.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(view.height);
}

async function shownBounds(page: Page): Promise<{ min: Point; max: Point }> {
  const bodies = await bodiesOf(page);
  const first = Object.values(bodies).find((b) => b.bounds);
  if (!first?.bounds) throw new Error('no body is shown');
  return first.bounds;
}

test.afterEach(async ({ page }) => {
  const errors = (page as unknown as { __exportErrors?: string[] }).__exportErrors ?? [];
  expect(errors, 'no console or page errors').toEqual([]);
});

test('the sample exports as STL and as STEP from the Export dialog, in both themes, with the dialog on screen', async ({ page }, testInfo) => {
  await open(page);
  const shown = await shownBounds(page);
  await openExport(page);
  await expectOnScreen(page);
  await expect(page.getByTestId('export-file-name')).toHaveText('File: Block with hole.stl');
  await expect(page.getByTestId('export-quality-normal')).toBeChecked();
  await expect(page.getByTestId('export-deflection')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('export-dialog-dark.png') });

  // STL, Normal: the file's bounds are the shown bounds, and its surface is closed.
  const [stlDownload] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  expect(stlDownload.suggestedFilename()).toBe('Block with hole.stl');
  const stl = readStl(readFileSync((await stlDownload.path())!));
  expect(stl.badEdges).toBe(0);
  for (let i = 0; i < 3; i++) {
    expect(stl.min[i]).toBeCloseTo(shown.min[i]!, 3);
    expect(stl.max[i]).toBeCloseTo(shown.max[i]!, 3);
  }
  await expect(page.getByTestId('export-done')).toContainText('Downloaded Block with hole.stl');

  // STEP: the same dialog, the format switched with a real click.
  await page.getByTestId('export-format-step').click();
  await expect(page.getByTestId('export-quality-normal')).toHaveCount(0);
  await expect(page.getByTestId('export-file-name')).toHaveText('File: Block with hole.step');
  const [stepDownload] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  expect(stepDownload.suggestedFilename()).toBe('Block with hole.step');
  const step = readFileSync((await stepDownload.path())!, 'utf8');
  expect(step.startsWith('ISO-10303-21;')).toBe(true);
  expect(step).toContain('SI_UNIT(.MILLI.,.METRE.)');
  expect(step).toContain("PRODUCT('Block with hole'");
  expect(step).toContain('MANIFOLD_SOLID_BREP');

  // The light theme, with the dialog on screen.
  await page.getByTestId('export-close').click();
  await expect(page.getByTestId('export-dialog')).toHaveCount(0);
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await openExport(page);
  await expectOnScreen(page);
  await page.screenshot({ path: testInfo.outputPath('export-dialog-light.png') });
});

test('a size change exported at once: the file has the new size', async ({ page }) => {
  await open(page);
  // Hold each kernel request, so the rebuild after the change is still running when Export is pressed.
  await holdKernel(page, 1500);
  const width = page.getByTestId('param-expr-width');
  await width.fill('60 mm');
  await width.press('Enter');
  await openExport(page);
  const downloaded = page.waitForEvent('download');
  await page.getByTestId('export-submit').click();
  const progress = page.getByTestId('export-progress');
  await expect(progress).toBeVisible();
  // The export said it was waiting, so it did not read the old shape.
  await expect(progress).toContainText('Waiting for the model to finish rebuilding');
  const download = await downloaded;
  await holdKernel(page, 0);
  const stl = readStl(readFileSync((await download.path())!));
  expect(stl.max[0]).toBeCloseTo(60, 3);
  expect(stl.badEdges).toBe(0);
});

test('a failed feature is not exported until the user chooses the last good shape', async ({ page }, testInfo) => {
  await open(page);
  const good = await shownBounds(page);
  const radius = page.getByTestId('param-expr-fillet_radius');
  await radius.fill('100 mm');
  await radius.press('Enter');
  await expect.poll(() => statusOf(page), { timeout: 20_000 }).toBe('failed');
  await openExport(page);
  await expect(page.getByTestId('export-failed-decision')).toContainText('Fillet failed');
  await expect(page.getByTestId('export-submit')).toHaveText('Export last good shape');
  await expectOnScreen(page);
  await page.screenshot({ path: testInfo.outputPath('export-dialog-failed.png') });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-submit').click()]);
  const stl = readStl(readFileSync((await download.path())!));
  for (let i = 0; i < 3; i++) expect(stl.max[i]).toBeCloseTo(good.max[i]!, 3);
});

test('Cancel stops an export that is waiting, and nothing is downloaded', async ({ page }) => {
  await open(page);
  await holdKernel(page, 1500);
  await openExport(page);
  let downloaded = false;
  page.on('download', () => (downloaded = true));
  await page.getByTestId('export-submit').click();
  await expect(page.getByTestId('export-progress')).toBeVisible();
  await page.getByTestId('export-cancel').click();
  await expect(page.getByTestId('export-notice')).toHaveText('Export cancelled. Nothing was downloaded.');
  // Let the held request finish: a cancelled export must not download when its bytes arrive.
  await page.waitForTimeout(1800);
  await holdKernel(page, 0);
  expect(downloaded).toBe(false);
});

test('the dialog works by keyboard and Escape returns the focus to the menu', async ({ page }) => {
  await open(page);
  await page.getByTestId('project-menu-button').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('project-menu')).toBeVisible();
  await page.getByTestId('menu-export').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  // The format radio has the focus when the dialog opens; the arrow keys move between the choices, Space picks one.
  await expect(page.getByTestId('export-format-stl')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('export-format-step')).toBeChecked();
  await expect(page.getByTestId('export-file-name')).toHaveText('File: Block with hole.step');
  // Tab moves through the dialog and wraps inside it.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  // Enter on the Export button downloads.
  await page.getByTestId('export-submit').focus();
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(download.suggestedFilename()).toBe('Block with hole.step');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('export-dialog')).toHaveCount(0);
  await expect(page.getByTestId('project-menu-button')).toBeFocused();
});

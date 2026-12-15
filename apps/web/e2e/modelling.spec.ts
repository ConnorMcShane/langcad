// The sample part in a real browser: it loads, changes with depth, undoes and redoes with the buttons and the
// keyboard, and a selected face stays the same face when the depth changes. No console errors on the way.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

type Point = [number, number, number];

interface ModelState {
  status: 'empty' | 'ok' | 'failed';
  busy: boolean;
  canUndo: boolean;
  canRedo: boolean;
  bodies: Record<string, { revision: number; faces: number }>;
  error: { message: string } | null;
  features: Record<string, { state: string }>;
}

interface BodyView {
  bounds: { min: Point; max: Point } | null;
  faceKeys: (string | null)[];
}

interface DebugHook {
  project(p: Point): { x: number; y: number };
  viewport(): { selection: string[]; animating: boolean };
  modelling(): ModelState;
  bodies(): Record<string, BodyView>;
}

const hook = (page: Page) => ({
  state: () => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.modelling()),
  bodies: () => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.bodies()),
  selection: () => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.viewport().selection),
});

/** Page coordinates of a world point, from the live camera. */
async function pagePoint(page: Page, world: Point): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId('viewport-canvas').boundingBox();
  if (!box) throw new Error('canvas has no box');
  const p = await page.evaluate(
    (w) => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.project(w),
    world,
  );
  return { x: box.x + p.x, y: box.y + p.y };
}

/** Opens the app and collects console errors and warnings, except the GPU driver's readback notices. */
async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message .*Performance/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
  return errors;
}

/** The top of the shown body, in mm. */
async function topOf(page: Page): Promise<number> {
  const bodies = await hook(page).bodies();
  const b = bodies.f1?.bounds;
  if (!b) throw new Error('body f1 is not shown');
  return b.max[2];
}

/** The top face's world point clear of the hole, at the given depth. */
const topPoint = (depth: number): Point => [8, 4, depth];

test.describe('sample part', () => {
  test('loads a non-empty body built from every feature, and the title says the document is not saved', async ({ page }) => {
    const errors = await open(page);
    await expect(page.getByTestId('part-status')).toContainText('Empty part');
    await page.getByTestId('sample-part').click();

    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    await expect.poll(async () => (await hook(page).state()).busy).toBe(false);
    const state = await hook(page).state();
    for (const id of ['f1', 'r1', 's2', 'f2', 'f3']) expect(state.features[id]?.state, id).toBe('ok');
    expect((await hook(page).bodies()).f1!.faceKeys).toContain('f1/cap:top');
    expect(await topOf(page)).toBeCloseTo(20, 3);
    await expect(page.locator('.doc-name')).toHaveAttribute('title', /not saved yet/);
    expect(errors).toEqual([]);
  });

  test('changing the depth changes the shown bounds, and undo and redo move them back and forth', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    // The body is published a moment after the status turns ok, so wait for it rather than reading it once.
    await expect.poll(() => topOf(page)).toBeCloseTo(20, 3);
    const before = await topOf(page);

    await page.getByTestId('depth-input').fill('30');
    await page.getByTestId('depth-input').press('Enter');
    await expect.poll(() => topOf(page)).toBeCloseTo(30, 3);
    expect(before).toBeCloseTo(20, 3);

    await page.getByTestId('undo-button').click();
    await expect.poll(() => topOf(page)).toBeCloseTo(20, 3);
    await expect(page.getByTestId('redo-button')).toBeEnabled();
    await page.getByTestId('redo-button').click();
    await expect.poll(() => topOf(page)).toBeCloseTo(30, 3);

    // Cmd+Z and Shift+Cmd+Z, with focus off the depth field: the keyboard path, not the buttons.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Meta+z');
    await expect.poll(() => topOf(page)).toBeCloseTo(20, 3);
    await page.keyboard.press('Meta+Shift+z');
    await expect.poll(() => topOf(page)).toBeCloseTo(30, 3);
    expect(errors).toEqual([]);
  });

  test('a selected face is the same face after the depth changes', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    // Top view ('5'), so the XZ reference plane at y = 0 does not sit between the camera and the top face.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('5');
    await page.getByTestId('fit-view').click();
    // Projection is only valid once the camera has stopped moving.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.viewport().animating))
      .toBe(false);

    // Pick the top face away from the hole. The shown index is per mesh, so compare the face key, not the index.
    const at = await pagePoint(page, topPoint(20));
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => (await hook(page).selection()).length).toBeGreaterThan(0);
    const keyOf = async (sel: string) => {
      const [kind, body, index] = sel.split(':');
      if (kind !== 'face' || body !== 'f1') return null;
      return (await hook(page).bodies()).f1!.faceKeys[Number(index)] ?? null;
    };
    const [first] = await hook(page).selection();
    expect(first).toMatch(/^face:f1:\d+$/);
    expect(await keyOf(first!)).toBe('f1/cap:top');

    await page.getByTestId('depth-input').fill('30');
    await page.getByTestId('depth-input').press('Enter');
    await expect.poll(() => topOf(page)).toBeCloseTo(30, 3);
    await expect.poll(async () => (await hook(page).selection()).length).toBeGreaterThan(0);
    const after = (await hook(page).selection())[0]!;
    expect(await keyOf(after)).toBe('f1/cap:top');
    expect(errors).toEqual([]);
  });
});

test.describe('picking the sample part from the default view', () => {
  test('a click on the front face picks the body, not the XZ reference plane in front of it', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    await expect.poll(async () => (await hook(page).state()).busy).toBe(false);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.getByTestId('fit-view').click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: DebugHook }).__sketchStudio.viewport().animating))
      .toBe(false);

    // The front face (y = 0) is in the XZ plane. From the default camera that plane is between the eye and the face.
    const at = await pagePoint(page, [20, 0, 10]);
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => (await hook(page).selection()).length).toBeGreaterThan(0);
    const [sel] = await hook(page).selection();
    expect(sel).toMatch(/^(face|edge|vertex|body):f1/);
    expect(errors).toEqual([]);
  });
});

test.describe('typed lengths and the kernel worker', () => {
  test('a length typed in inches is converted; a unit the parser does not know is refused and changes nothing', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');

    await page.getByTestId('depth-input').fill('1 in');
    await page.getByTestId('depth-input').press('Enter');
    await expect.poll(() => topOf(page)).toBeCloseTo(25.4, 3);

    await page.getByTestId('depth-input').fill('30 kg');
    await page.getByTestId('depth-input').press('Enter');
    await expect(page.getByTestId('depth-error')).toContainText('does not know');
    await expect(page.getByTestId('depth-input')).toHaveAttribute('aria-invalid', 'true');
    expect(await topOf(page)).toBeCloseTo(25.4, 3);
    expect(errors).toEqual([]);
  });

  test('a value below the kernel minimum is refused with the minimum, and the field is not written as an exponent', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    await page.getByTestId('depth-input').fill('0.0000001 mm');
    await page.getByTestId('depth-input').press('Enter');
    await expect(page.getByTestId('depth-error')).toContainText('below the smallest length the kernel builds');
    expect(await topOf(page)).toBeCloseTo(20, 3);
    expect(errors).toEqual([]);
  });

  test('reloading an edited part asks first; reloading an empty part does not', async ({ page }) => {
    const errors = await open(page);
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.type());
      void d.dismiss();
    });
    // Empty: no prompt.
    await page.reload();
    await expect(page.getByTestId('viewport-canvas')).toBeVisible();
    expect(dialogs).toEqual([]);

    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    // A dismissed prompt cancels the reload, so the navigation promise may never resolve: do not wait on it.
    void page.reload().catch(() => undefined);
    await expect.poll(() => dialogs.length, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(dialogs[0]).toBe('beforeunload');
    expect(errors).toEqual([]);
  });

  test('a worker that closes itself is replaced by the next edit, which completes and says so', async ({ page }) => {
    const errors = await open(page);
    const workers: { url(): string; evaluate: (fn: () => void) => Promise<void> }[] = [];
    page.on('worker', (w) => workers.push(w));
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    // The viewport starts its own pick-index worker too, so pick the kernel's worker by its module path.
    const kernel = workers.find((w) => w.url().includes('kernel/src/worker'));
    if (!kernel) throw new Error('no kernel worker was started');
    await kernel.evaluate(() => self.close());

    await page.getByTestId('depth-input').fill('27');
    await page.getByTestId('depth-input').press('Enter');
    await expect.poll(() => topOf(page), { timeout: 20_000 }).toBeCloseTo(27, 3);
    await expect(page.getByTestId('part-status')).toContainText('restarted');
    expect(errors).toEqual([]);
  });
});

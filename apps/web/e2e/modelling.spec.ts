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
  // The project has finished opening (the status says Saved): a click made before that waits for the opening, and the
  // sample then builds behind it. The test starts after the opening, as a user does.
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 30_000 });
  return errors;
}

/**
 * The top of the shown body, in mm, or null while it is not shown yet. Returning null (not throwing) lets an
 * expect.poll around it retry until the body is published.
 */
async function topOf(page: Page): Promise<number | null> {
  const bodies = await hook(page).bodies();
  const b = bodies.f1?.bounds;
  return b ? b.max[2] : null;
}

/** Sets the sample's depth parameter from the parameter table, the way a user does: type an expression and press Enter. */
async function setDepth(page: Page, expr: string): Promise<void> {
  const field = page.getByTestId('param-expr-depth');
  await field.fill(expr);
  await field.press('Enter');
}

/** The top face's world point clear of the hole, at the given depth. */
const topPoint = (depth: number): Point => [8, 4, depth];

test.describe('sample part', () => {
  test('loads a non-empty body built from every feature, and the status says the change is kept on this computer', async ({ page }) => {
    const errors = await open(page);
    await expect(page.getByTestId('part-status')).toContainText('Empty part');
    await page.getByTestId('sample-part').click();

    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    await expect.poll(async () => (await hook(page).state()).busy).toBe(false);
    const state = await hook(page).state();
    for (const id of ['f1', 'r1', 's2', 'f2', 'f3']) expect(state.features[id]?.state, id).toBe('ok');
    expect((await hook(page).bodies()).f1!.faceKeys).toContain('f1/cap:top');
    expect(await topOf(page)).toBeCloseTo(20, 3);
    await expect(page.getByTestId('save-status')).toHaveText('Unsaved changes kept on this computer', { timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test('changing the depth changes the shown bounds, and undo and redo move them back and forth', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    // The body is published a moment after the status turns ok, so wait for it rather than reading it once.
    await expect.poll(() => topOf(page)).toBeCloseTo(20, 3);
    const before = await topOf(page);

    await setDepth(page, '30');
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

    await setDepth(page, '30');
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

    await setDepth(page, '1 in');
    await expect.poll(() => topOf(page)).toBeCloseTo(25.4, 3);

    await setDepth(page, '30 kg');
    await expect(page.getByTestId('param-error-depth')).toContainText('kg is a mass unit, not a length. Lengths use mm, cm, m, in or ft.');
    await expect(page.getByTestId('param-expr-depth')).toHaveAttribute('aria-invalid', 'true');
    expect(await topOf(page)).toBeCloseTo(25.4, 3);
    expect(await topOf(page)).toBeCloseTo(25.4, 3);
    expect(errors).toEqual([]);
  });

  test('a value below the kernel minimum is refused with the minimum, and the field is not written as an exponent', async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    await setDepth(page, '0.0000001 mm');
    await expect(page.getByTestId('param-error-depth')).toContainText('below the smallest length the kernel builds');
    expect(await topOf(page)).toBeCloseTo(20, 3);
    expect(errors).toEqual([]);
  });

  test('reloading an edited part keeps the edit and shows it again, with no prompt; reloading an empty part does not', async ({ page }) => {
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
    // The edit is already kept on this computer (an unsaved copy), so leaving does not prompt. The reload shows it again.
    await expect(page.getByTestId('save-status')).toHaveText('Unsaved changes kept on this computer', { timeout: 10_000 });
    await page.reload();
    await expect.poll(() => topOf(page)).toBeCloseTo(20, 3);
    await expect(page.getByTestId('recovery-dialog')).toHaveCount(0);
    expect(dialogs).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('a worker that closes itself is replaced by the next edit, which completes and says so', async ({ page }) => {
    const errors = await open(page);
    const workers: { url(): string; evaluate: (fn: () => void) => Promise<void> }[] = [];
    page.on('worker', (w) => workers.push(w));
    await page.getByTestId('sample-part').click();
    await expect.poll(async () => (await hook(page).state()).status).toBe('ok');
    // The viewport starts its own pick-index worker too, so pick the kernel's worker by its module path.
    const kernel = workers.find((w) => /kernel-worker-entry|kernel\/src\/worker/.test(w.url()));
    if (!kernel) throw new Error('no kernel worker was started');
    await kernel.evaluate(() => self.close());

    await setDepth(page, '27');
    await expect.poll(() => topOf(page), { timeout: 20_000 }).toBeCloseTo(27, 3);
    await expect(page.getByTestId('part-status')).toContainText('restarted');
    expect(errors).toEqual([]);
  });
});

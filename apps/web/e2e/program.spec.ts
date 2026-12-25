// ADR-019 end to end, with the kernel in the browser: the program text is the model. Text makes a part with a feature history, the
// tools change the text, undo and redo and a reload keep both together, and the assistant writes, corrects and applies the same text.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { designTurns, FakeAssistantBackend } from './support/fake-assistant-backend';

const MOUNT = readFileSync('packages/engine/examples/motor-mount.cad', 'utf8');
const status = (page: Page) => page.getByTestId('save-status');
const text = (page: Page) => page.getByTestId('program-text');
const row = (page: Page, id: string) => page.getByTestId(`feature-row-${id}`);

async function volume(page: Page): Promise<number> {
  return page.evaluate(() => {
    const bodies = (window as unknown as { __sketchStudio: { bodies(): Record<string, { volume: number }> } }).__sketchStudio.bodies();
    return Object.values(bodies).reduce((sum, b) => sum + b.volume, 0);
  });
}

async function openPane(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await expect(page.getByTestId('program-pane')).toBeVisible();
  return errors;
}

test('a program becomes an editable part, and the tools, undo, save and reload keep text and part together', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await openPane(page);
  await text(page).fill(MOUNT);
  await text(page).press('ControlOrMeta+Enter');
  await expect(row(page, 'other_gusset')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => volume(page), { timeout: 60_000 }).toBeGreaterThan(20_000);
  await expect(page.getByTestId('program-status')).toHaveText('Same as the model');
  await expect(page.getByTestId('project-name')).toHaveValue('NEMA 17 motor mount');
  const first = await volume(page);

  // A size changed in the parameter list changes one line. The comments stay.
  const field = page.getByTestId('param-expr-width');
  await field.fill('70 mm');
  await field.press('Enter');
  await expect.poll(() => volume(page), { timeout: 30_000 }).toBeGreaterThan(first * 1.1);
  const edited = MOUNT.replace('width = 56 mm', 'width = 70 mm');
  await expect(text(page)).toHaveValue(edited);
  const wide = await volume(page);

  // Undo and redo move the text and the part together.
  await page.getByTestId('undo-button').click();
  await expect(text(page)).toHaveValue(MOUNT);
  await expect.poll(() => volume(page)).toBeCloseTo(first, 0);
  await page.getByTestId('redo-button').click();
  await expect(text(page)).toHaveValue(edited);

  // A step switched off in the tree is written in the text.
  await page.getByRole('button', { name: /^Suppress Corners/ }).click();
  await expect(text(page)).toHaveValue(/corners = fillet\(.*(off|suppress)/);
  await expect(text(page)).toHaveValue(/# An L seen from the side/);
  await page.getByTestId('undo-button').click();
  await expect(text(page)).toHaveValue(edited);

  await page.keyboard.press('ControlOrMeta+s');
  await expect(status(page)).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect.poll(() => volume(page), { timeout: 60_000 }).toBeCloseTo(wide, 0);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(edited);
  expect(errors).toEqual([]);
});

test('an error is shown at its line and changes nothing', async ({ page }) => {
  const errors = await openPane(page);
  await text(page).fill('model("Plate")\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (20, 10))\n}\nplate = extrude(s, distanse: 5 mm)\n');
  await expect(page.getByTestId('program-problems')).toContainText('Line 5');
  await expect(page.getByTestId('program-problems')).toContainText('distance');
  await expect(page.getByTestId('program-apply')).toBeDisabled();
  await page.getByTestId('program-revert').click();
  await expect(page.getByTestId('program-problems')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the assistant writes a part, corrects its error, looks at it, and the result is one undo step', async ({ page }) => {
  test.setTimeout(120_000);
  const backend = await FakeAssistantBackend.start();
  try {
    backend.turn = designTurns([
      { tool: 'write_model', input: { program: MOUNT.replace('distance: wall, cut: body', 'distance: wal, cut: body') } },
      { tool: 'edit_model', input: { edits: [{ find: 'distance: wal,', replace: 'distance: wall,' }] } },
      { tool: 'view_model', input: { views: 'iso, front', section: 'X=0' } },
      { text: 'The mount is ready. Change width to fit another motor.' },
    ]);
    await page.addInitScript((url) => {
      (window as unknown as { __CAD_ASSISTANT_BACKEND__: string }).__CAD_ASSISTANT_BACKEND__ = url;
    }, backend.url);
    const errors = await openPane(page);
    await page.getByTestId('tab-assistant').click();
    await page.getByTestId('start-model').click();
    await expect(page.getByTestId('model-ready')).toBeVisible();
    await page.getByTestId('composer-input').fill('Make a mount for a NEMA 17 motor');
    await page.getByTestId('send-message').click();
    await expect(page.getByTestId('message-assistant')).toHaveAttribute('data-status', 'complete', { timeout: 90_000 });

    const steps = page.getByTestId('assistant-steps');
    await expect(steps.locator('li')).toHaveCount(3);
    await expect(steps).toContainText('1 error to correct');
    await expect(steps.locator('img')).toBeVisible();
    await expect(row(page, 'other_gusset')).toBeVisible();
    await expect(text(page)).toHaveValue(MOUNT);
    await expect.poll(() => volume(page), { timeout: 30_000 }).toBeGreaterThan(20_000);

    // What the model was told: the place of the error, then the measured part and a picture.
    const bodies = backend.callsTo('/api/chat/stream').map((c) => JSON.stringify(c.body));
    expect(bodies).toHaveLength(4);
    expect(bodies[1]).toMatch(/line \d+, column \d+/);
    expect(bodies[1]).toContain('wall');
    expect(bodies[2]).toContain('BUILT: every step built');
    expect(bodies[2]).toContain('image/png');

    await page.getByTestId('undo-button').click();
    await expect(page.getByTestId('undo-button')).toBeDisabled();
    await expect.poll(() => volume(page)).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await backend.close();
  }
});

test('a part that the program hides is not shown, and its eye button shows it again', async ({ page }) => {
  const errors = await openPane(page);
  await text(page).fill('model("Two")\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (20, 20))\n}\nbox = extrude(s, distance: 10 mm)\nt = sketch(on: XY) {\n  r = rect(center: (40, 0), size: (20, 20))\n}\nlid = extrude(t, distance: 10 mm)\nshow(lid, visible: false)\n');
  await text(page).press('ControlOrMeta+Enter');
  const eye = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(eye('Show Lid')).toBeVisible({ timeout: 60_000 });
  await expect(eye('Hide Box')).toBeVisible();
  await eye('Show Lid').click();
  await expect(eye('Hide Lid')).toBeVisible();
  expect(errors).toEqual([]);
});

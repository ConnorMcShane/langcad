// Picking from the feature list while a feature dialog is open. Rows are clicked with the mouse, as a user would.
// A sketch fills the Profile of an extrude or revolve. A plane or a feature does not fit, and the dialog says why.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

interface Hook {
  modelling(): { document: { features: { id: string; name: string; kind: string }[] } };
}

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
  return errors;
}

async function loadSample(page: Page): Promise<void> {
  await page.getByTestId('sample-part').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().document.features.length)).toBeGreaterThan(0);
}

/** The id of the feature with this name, read from the document. */
async function idOf(page: Page, name: string): Promise<string> {
  const id = await page.evaluate(
    (n) => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().document.features.find((f) => f.name === n)?.id ?? null,
    name,
  );
  if (!id) throw new Error(`no feature named ${name}`);
  return id;
}

async function featureCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __sketchStudio: Hook }).__sketchStudio.modelling().document.features.length);
}

test.describe('picking from the feature list while a dialog is open', () => {
  test('a sketch row fills the profile; a second click says it is already the profile; a plane row is refused with the reason', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const before = await featureCount(page);
    const block = await idOf(page, 'Block profile');
    const hole = await idOf(page, 'Hole profile');

    await page.getByTestId('new-extrude').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await expect(page.getByTestId(`region-${block}-0`)).not.toBeChecked();

    // A sketch row, clicked with the mouse, fills the profile field.
    await page.getByTestId(`feature-select-${block}`).click();
    await expect(page.getByTestId('dialog-list-note')).toContainText('Profile set to Block profile, region 1.');
    await expect(page.getByTestId(`region-${block}-0`)).toBeChecked();

    // The same row again changes nothing and says why.
    await page.getByTestId(`feature-select-${block}`).click();
    await expect(page.getByTestId('dialog-list-note')).toContainText('already the profile');
    await expect(page.getByTestId(`region-${block}-0`)).toBeChecked();

    // A plane row does not fit the profile field: refused, nothing changes.
    await page.getByTestId('tree-plane-xy').click();
    await expect(page.getByTestId('dialog-list-note')).toContainText('does not fill a field in this feature');
    await expect(page.getByTestId('dialog-list-note')).toHaveClass(/is-refused/);
    await expect(page.getByTestId(`region-${block}-0`)).toBeChecked();

    // Another sketch row replaces the profile.
    await page.getByTestId(`feature-select-${hole}`).click();
    await expect(page.getByTestId('dialog-list-note')).toContainText('Profile set to Hole profile, region 1.');
    await expect(page.getByTestId(`region-${hole}-0`)).toBeChecked();
    await expect(page.getByTestId(`region-${block}-0`)).not.toBeChecked();

    // Nothing was added to the document while the dialog was open; Escape closes it and leaves no trace.
    expect(await featureCount(page)).toBe(before);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    expect(await featureCount(page)).toBe(before);
    expect(errors).toEqual([]);
  });

  test('a sketch row on a revolve fills the profile and asks for an axis; on a fillet it is refused', async ({ page }) => {
    const errors = await open(page);
    await loadSample(page);
    const block = await idOf(page, 'Block profile');

    await page.getByTestId('new-revolve').click();
    await page.getByTestId(`feature-select-${block}`).click();
    await expect(page.getByTestId('dialog-list-note')).toContainText('Now choose an axis line.');
    await expect(page.getByTestId(`region-${block}-0`)).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);

    // A fillet takes its edges from the viewport, so a sketch row is refused.
    await page.getByTestId('new-fillet').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await page.getByTestId(`feature-select-${block}`).click();
    await expect(page.getByTestId('dialog-list-note')).toContainText('Edges and faces are picked in the viewport');
    await expect(page.getByTestId('dialog-list-note')).toHaveClass(/is-refused/);
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe('an empty part', () => {
  test('the viewport says what to do, and the part line says it is empty', async ({ page }) => {
    const errors = await open(page);
    await expect(page.getByTestId('part-status')).toContainText('Empty part.');
    await expect(page.getByText('Nothing is modelled yet. Choose Sketch in the toolbar and pick a plane to start.', { exact: false })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

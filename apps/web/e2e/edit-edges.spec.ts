// Editing fillets and chamfers that a program (so also the assistant) chose by a rule, and picking a rim that is in pieces.
import { expect, test, type Page } from '@playwright/test';
import { clickWorld, open, SHOTS, waitIdle } from './pattern-helpers';

async function text(page: Page): Promise<string> {
  await page.getByTestId('program-toggle').click();
  const out = await page.getByTestId('program-text').inputValue();
  await page.getByTestId('program-toggle').click();
  return out;
}

async function write(page: Page, program: string): Promise<void> {
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('program-text').fill(program);
  await page.getByTestId('program-apply').click();
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
}

const BAR = `model("Bar")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (60, 20)) }
bar = extrude(s, distance: 10 mm)
soft = chamfer(edges(bar.top), distance: 1.5 mm)
`;

test('a chamfer that follows a rule keeps it when only its size is changed', async ({ page }) => {
  const errors = await open(page);
  await write(page, BAR);
  await page.getByTestId('feature-row-soft').dblclick();
  await expect(page.getByTestId('edges-by-rule')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}edges-rule.png` });
  await page.getByTestId('field-size').fill('3 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 20_000 });
  expect(await text(page)).toContain('chamfer(edges(bar.top), distance: 3 mm)');
  expect(errors).toEqual([]);
});

// The notch parts the front edge of the top in two pieces, which lie between the same two faces and so have one name.
const NOTCHED = `model("Notched")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (60, 20)) }
block = extrude(s, distance: 10 mm)
top = plane(XY, offset: 6 mm)
n = sketch(on: top) { r = rect(center: (0, -10), size: (10, 8)) }
notch = extrude(n, distance: 10 mm, cut: block)
`;

test('each piece of an edge that is in two pieces can be rounded, and edited later', async ({ page }) => {
  const errors = await open(page);
  for (const x of [-17.5, 17.5]) {
    await write(page, NOTCHED);
    await page.getByTestId('new-fillet').click();
    await expect(page.getByTestId('feature-dialog')).toBeVisible();
    await clickWorld(page, [x, -10, 10]);
    await page.getByTestId('field-size').fill('2 mm');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 20_000 });
    const made = /fillet\(edges\(block\.top, near: \((-?[\d.]+), -10, 10\)\), radius: 2 mm\)/.exec(await text(page));
    expect(made, await text(page)).not.toBeNull();
    expect(Number(made?.[1])).toBeCloseTo(x, 3);
    // Opened again, it finds the same piece.
    await page.locator('[data-testid^="feature-row-"]').last().dblclick();
    await page.getByTestId('field-size').fill('1 mm');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 20_000 });
    expect(await text(page)).toContain(`near: (${made![1]}, -10, 10)), radius: 1 mm)`);
  }
  expect(errors).toEqual([]);
});

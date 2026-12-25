// Editing fillets and chamfers that a program (so also the assistant) chose by a rule, and picking a rim that is in pieces.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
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
    const made = /fillet\(edge\(block\.top, block\.side\(r_bottom\), near: \((-?[\d.]+), -10, 10\)\), radius: 2 mm\)/.exec(await text(page));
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

// Every step of a program opens from the list, and OK without a change leaves the program as it was.
async function okChangesNothing(page: Page, id: string): Promise<void> {
  const before = await text(page);
  await page.getByTestId(`feature-select-${id}`).dblclick();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await expect(page.getByTestId('feature-dialog')).not.toContainText('Loading');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 20_000 });
  await waitIdle(page);
  expect(await text(page)).toBe(before);
}

test('a wheel that sits on a copy of an axle stays on that copy', async ({ page }) => {
  const errors = await open(page);
  await write(page, readFileSync(new URL('../../../packages/engine/examples/cart.cad', import.meta.url), 'utf8'));
  await okChangesNothing(page, 'back_left');
  await okChangesNothing(page, 'back_axle');
  expect(errors).toEqual([]);
});

test('threads, moves, turns, sizes, leaning and thicker faces and sheets open from the list and keep what they say', async ({ page }) => {
  const errors = await open(page);
  await write(page, `model("Steps")
s = sketch(on: XY) { r = circle(center: (0, 0), diameter: 20) }
rod = extrude(s, distance: 30 mm)
ridge = thread(rod.side(r), size: "M20", pitch: 2.5 mm, length: 10 mm)
b = move(rod, by: (40, 0, 0), copy: true)
c = rotate(rod, about: X, angle: 30 deg, copy: true)
d = scale(c, factor: 1.5)
t = sketch(on: XY) { q = rect(center: (0, 60), size: (30, 20)) }
block = extrude(t, distance: 15 mm)
lean = draft([block.front, block.back], angle: 3 deg, neutral: XY)
fat = thicken(block.top, thickness: 2 mm)
w = sketch(on: XY) { e = line((-10, 90), (10, 90)) }
wall = surface(w, depth: 12 mm)
sketch_2 = sketch(on: XY) { f = circle(center: (60, 60), diameter: 30) }
sketch_3 = sketch(on: XY) { n = circle(center: (60, 60), diameter: 20) }
foot = extrude(sketch_2, distance: 5 mm)
neck = extrude(sketch_3, distance: 25 mm, join: foot)
spiral = thread(neck.side(n), size: "M20", pitch: 2.5 mm, length: 10 mm)
`);
  for (const id of ['ridge', 'b', 'c', 'd', 'lean', 'fat', 'wall', 'spiral']) await okChangesNothing(page, id);
  await page.getByTestId('feature-row-b').hover();
  await expect(page.getByTestId('edit-b')).toBeVisible();
  expect(errors).toEqual([]);
});

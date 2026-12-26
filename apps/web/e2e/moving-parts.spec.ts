// Parts that move (ADR-022), with the real kernel: joints in the program give sliders at the foot of the view, a slider moves its part in
// the picture only, and an edit puts everything back.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { RECIPES } from '../../../packages/engine/src/recipes';
import { pressTool } from './support/tools';

const HINGED = readFileSync('packages/engine/examples/hinged-box.cad', 'utf8');
const GEARS = readFileSync('packages/engine/examples/gear-pair.cad', 'utf8');
const CLAMP = readFileSync('packages/engine/examples/bolted-clamp.cad', 'utf8');
const text = (page: Page) => page.getByTestId('program-text');

async function build(page: Page, program: string): Promise<void> {
  await text(page).fill(program);
  await text(page).press('ControlOrMeta+Enter');
  await expect(page.getByTestId('motion-bar')).toBeVisible({ timeout: 60_000 });
}

test('a hinge opens the lid in the view, and the model stays as it is', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, HINGED);
  const lid = page.getByTestId('motion-lid_hinge');
  const value = page.getByTestId('motion-value-lid_hinge');
  await expect(value).toHaveText('0°');
  const view = page.locator('.viewport-host canvas');
  const closed = await view.screenshot();
  await lid.focus();
  await lid.press('Home');
  await expect(value).toHaveText('-110°');
  await expect.poll(async () => (await view.screenshot()).equals(closed)).toBe(false);
  await expect(text(page)).toHaveValue(HINGED);
  await page.getByTestId('motion-reset').click();
  await expect(value).toHaveText('0°');

  // Playing moves it by itself until it is stopped.
  await page.getByTestId('motion-play-lid_hinge').click();
  await expect(value).not.toHaveText('0°');
  await page.getByTestId('motion-play-lid_hinge').click();
  const stopped = await value.textContent();
  await page.waitForTimeout(200);
  await expect(value).toHaveText(stopped!);

  // Another limit for the same joint is another slider, and undo brings the old one back.
  await build(page, HINGED.replace('from: -110 deg', 'from: -60 deg'));
  await expect(lid).toHaveAttribute('min', String(-Math.PI / 3), { timeout: 30_000 });
  await page.getByTestId('undo-button').click();
  await expect(lid).not.toHaveAttribute('min', String(-Math.PI / 3));
  await expect(text(page)).toHaveValue(HINGED);

  // Another model with other joints: the bar follows, and starts at rest.
  await build(page, GEARS);
  await expect(page.getByTestId('motion-value-drive')).toHaveText('0°', { timeout: 60_000 });
  await expect(page.getByTestId('motion-lid_hinge')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an assembly without joints comes apart in the view, and has a list of parts', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, CLAMP);
  // The bar takes one row and little of the view, also with the program open. Folded away it leaves a button, and nothing is lost.
  const bar = page.getByTestId('motion-bar');
  const viewHeight = (await page.locator('.viewport-host').boundingBox())!.height;
  expect((await bar.boundingBox())!.height).toBeLessThan(Math.min(60, viewHeight * 0.3));
  await page.getByTestId('motion-fold').click();
  await expect(page.getByTestId('motion-apart')).toHaveCount(0);
  await page.getByTestId('motion-unfold').click();
  await expect(page.getByTestId('motion-apart')).toBeVisible();
  await page.getByTestId('parts-toggle').click();
  await expect(page.getByTestId('parts-list').getByRole('row')).toHaveText(['1 ×UpperMake', '1 ×LowerMake', '2 ×M5 x 45 socket head screw, ISO 4762Buy', '2 ×M5 washer, ISO 7089Buy', '2 ×M5 nut, ISO 4032Buy']);
  await page.getByTestId('parts-toggle').click();

  // The guide: every step with its picture, and a file to keep.
  await page.getByTestId('guide-tool').click();
  const guide = page.frameLocator('[data-testid="assembly-guide-page"]');
  await expect(guide.getByRole('heading', { level: 2 })).toHaveText(['To buy', 'To make', 'Tools', 'All parts', 'Step 1 of 2', 'Step 2 of 2'], { timeout: 30_000 });
  await expect(guide.getByRole('img')).toHaveCount(9);
  const saved = page.waitForEvent('download');
  await page.getByTestId('assembly-guide-save').click();
  expect((await saved).suggestedFilename()).toBe('Bolted-clamp-assembly-guide.html');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('assembly-guide')).toHaveCount(0);
  // The drawings: a sheet for each part to make, none for the bought ones.
  await pressTool(page, 'drawing-tool');
  const sheets = page.frameLocator('[data-testid="drawing-page"]');
  await expect(sheets.getByRole('img')).toHaveCount(2, { timeout: 30_000 });
  await expect(sheets.getByRole('img', { name: 'Drawing of Upper' }).getByText('2 × ⌀5.5')).toBeVisible();
  const drawn = page.waitForEvent('download');
  await page.getByTestId('drawing-save').click();
  expect((await drawn).suggestedFilename()).toBe('Bolted-clamp-drawing.html');
  const kept = page.waitForEvent('download');
  await page.getByTestId('drawing-keep').click();
  expect((await kept).suggestedFilename()).toBe('Bolted-clamp-drawings.zip');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('drawing')).toHaveCount(0);
  // Only the part of the view above the bar, which changes by itself when a button has the focus.
  const box = (await page.locator('.viewport-host canvas').first().boundingBox())!;
  const picture = (): Promise<Buffer> => page.screenshot({ clip: { x: box.x + 80, y: box.y + 80, width: box.width - 280, height: box.height - 260 } });
  const together = await picture();
  const apart = page.getByTestId('motion-apart');
  await apart.focus();
  await apart.press('End');
  await expect(page.getByTestId('motion-apart-state')).toHaveText('100%');
  await expect.poll(async () => (await picture()).equals(together)).toBe(false);
  await page.getByTestId('motion-reset').click();
  await expect(page.getByTestId('motion-apart-state')).toHaveText('0%');
  await expect.poll(async () => (await picture()).equals(together)).toBe(true);
  // Fit takes in the parts where they are shown: the same button gives another view when they are apart.
  const settled = async (): Promise<Buffer> => {
    await page.getByTestId('fit-view').click();
    let last = await picture();
    await expect.poll(async () => {
      const now = await picture();
      const same = now.equals(last);
      last = now;
      return same;
    }, { intervals: [400] }).toBe(true);
    return last;
  };
  await apart.focus();
  await apart.press('End');
  await expect(page.getByTestId('motion-apart-state')).toHaveText('100%');
  const before = await picture();
  expect((await settled()).equals(before)).toBe(false);
  await expect(text(page)).toHaveValue(CLAMP);
  expect(errors).toEqual([]);
});

test('a part that can move is dragged in the view, and a drag beside it turns the view', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, `model("Cart on a rail")
a = sketch(on: XY) { outline = rect(center: (0, 0), size: (120, 20)) }
rail = extrude(a, distance: 5 mm)
up = plane(XY, offset: 5.5 mm)
b = sketch(on: up) { outline = rect(center: (0, 0), size: (30, 20)) }
cart = extrude(b, distance: 20 mm)
run = slider(cart, on: rail, along: X, from: -40 mm, to: 40 mm)
`);
  const value = page.getByTestId('motion-value-run');
  await expect(value).toHaveText('0 mm');
  await page.locator('.viewport-host').click({ position: { x: 90, y: 90 } });
  await page.keyboard.press('1');
  await page.keyboard.press('f');
  await page.waitForTimeout(700);
  const box = (await page.locator('.viewport-host canvas').first().boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const drag = async (fromX: number, fromY: number, by: number): Promise<void> => {
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(fromX + by / 2, fromY, { steps: 4 });
    await page.mouse.move(fromX + by, fromY, { steps: 4 });
    await page.mouse.up();
  };
  await drag(x, y, 60);
  await expect(value).not.toHaveText('0 mm');
  const right = parseFloat((await value.textContent())!);
  expect(right).toBeGreaterThan(2);
  // The part is gripped where it stands now, and goes back with the pointer.
  await drag(x + 60, y, -60);
  await expect.poll(async () => Math.abs(parseFloat((await value.textContent())!))).toBeLessThan(1);
  await drag(x, y, 2000);
  await expect(value).toHaveText('40 mm');
  // Empty space: the view turns, and the joint stays.
  await drag(box.x + 120, box.y + 120, 80);
  await expect(value).toHaveText('40 mm');
});

test('a rack that is dragged turns its gear, and stops at the end of its teeth', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, `model("Rack")
a = sketch(on: XY) { pinion = gear(center: (0, 0), teeth: 16, module: 2 mm) }
pinion = extrude(a, distance: 8 mm)
b = sketch(on: XY) { bar = rack(teeth: 16, meets: a.pinion, toward: -90 deg, base: 20 mm) }
bar = extrude(b, distance: 8 mm)
drive = gears(pinion, bar)
`);
  const value = page.getByTestId('motion-value-drive');
  await expect(value).toHaveText('0°');
  await page.locator('.viewport-host').click({ position: { x: 90, y: 90 } });
  await page.keyboard.press('5');
  await page.keyboard.press('f');
  // The keys went to the view, not into the program.
  await expect(page.getByTestId('program-text')).toHaveValue(/gears\(pinion, bar\)\n$/);
  await page.waitForTimeout(700);
  const box = (await page.locator('.viewport-host canvas').first().boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height * 0.7];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 4 });
  await expect.poll(async () => parseFloat((await value.textContent())!)).toBeGreaterThan(5);
  await page.mouse.move(x + 3000, y, { steps: 4 });
  await page.mouse.up();
  // 15 teeth of travel, half of it each way: 7.5 * 360 / 16.
  await expect(value).toHaveText('169°');
});

test('a part of the exploded view is dragged to another place, which the program keeps', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  const program = `model("Two blocks")
a = sketch(on: XY) { outline = rect(center: (0, 0), size: (60, 60)) }
low = extrude(a, distance: 20 mm)
up = plane(XY, offset: 20 mm)
b = sketch(on: up) { outline = rect(center: (0, 0), size: (60, 60)) }
high = extrude(b, distance: 20 mm)
`;
  await build(page, program);
  const apart = page.getByTestId('motion-apart');
  await apart.focus();
  await apart.press('End');
  await expect(page.getByTestId('motion-apart-state')).toHaveText('100%');
  await page.getByTestId('fit-view').click();
  await page.waitForTimeout(700);
  await expect(page.getByTestId('motion-automatic')).toHaveCount(0);
  const box = (await page.locator('.viewport-host canvas').first().boundingBox())!;
  // The upper block fills the view above the middle.
  const [x, y] = [box.x + box.width / 2, box.y + box.height * 0.36];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 40, { steps: 4 });
  await page.mouse.move(x, y - 80, { steps: 4 });
  await page.mouse.up();
  await expect(text(page)).toHaveValue(/\nexplode\(high, by: \(0, 0, \d+ mm\)\)\n$/, { timeout: 15_000 });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // The view stays apart, and the place can be given up again.
  await expect(page.getByTestId('motion-apart-state')).toHaveText('100%');
  await page.getByTestId('motion-automatic').click();
  await expect(text(page)).toHaveValue(program);
  await page.getByTestId('undo-button').click();
  await expect(text(page)).toHaveValue(/explode\(high/);
  expect(errors).toEqual([]);
});

test('a cable bends along with a joint, and lies as drawn again after Reset', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, `model("Arm")
base_s = sketch(on: XY) { r = rect(center: (0, 0), size: (40, 40)) }
base = extrude(base_s, distance: 20 mm)
top = plane(XY, offset: 21 mm)
arm_s = sketch(on: top) { r = rect(corner: (-5, -5), size: (65, 10)) }
arm = extrude(arm_s, distance: 5 mm)
lead = cable(from: (15, 15, 20), to: (50, 5, 23.5), via: [(15, 15, 40), (50, 25, 40), (50, 25, 23.5)], diameter: 2 mm)
turn = hinge(arm, on: base, axis: Z, from: -90 deg, to: 90 deg)
`);
  // Only the cable is left in the view, so what changes there is the cable.
  for (const id of ['base', 'arm']) await page.getByTestId(`body-visible-${id}`).click();
  // The part of the view above the bar with the sliders, which changes too.
  const [view, bar] = [(await page.locator('.viewport-host canvas').boundingBox())!, (await page.getByTestId('motion-bar').boundingBox())!];
  const look = () => page.screenshot({ clip: { x: bar.x, y: view.y, width: bar.width, height: bar.y - view.y - 10 } });
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  const drawn = await look();
  await test.info().attach('drawn', { body: drawn, contentType: 'image/png' });
  const slider = page.getByTestId('motion-turn');
  await slider.focus();
  await slider.press('Home');
  await expect(page.getByTestId('motion-value-turn')).toHaveText('-90°');
  await expect.poll(async () => (await look()).equals(drawn)).toBe(false);
  await page.screenshot({ path: test.info().outputPath('bent.png') });
  await page.getByTestId('motion-reset').click();
  await page.mouse.move(5, 5);
  await expect.poll(async () => (await look()).equals(drawn)).toBe(true);
  expect(errors).toEqual([]);
});

test('a crank goes round, and what its rod pushes goes along', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, RECIPES.find((r) => r.name === 'crank-and-slide')!.program);
  // The rod and the slide follow, so there is one slider for the three joints.
  await expect(page.locator('.motion-drives input[data-testid^="motion-"]:not([data-testid="motion-apart"])')).toHaveCount(1);
  const turn = page.getByTestId('motion-turn');
  const view = page.locator('.viewport-host canvas');
  const rest = await view.screenshot();
  await turn.fill(String(Math.PI));
  await expect(page.getByTestId('motion-value-turn')).toHaveText('180°');
  await expect.poll(async () => (await view.screenshot()).equals(rest)).toBe(false);
  await page.getByTestId('motion-reset').click();
  await expect(page.getByTestId('motion-value-turn')).toHaveText('0°');
});

test('a cam lifts the part that rests on it', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('program-toggle').click();
  await build(page, RECIPES.find((r) => r.name === 'cam-and-follower')!.program);
  await expect(page.locator('.motion-drives input[data-testid^="motion-"]:not([data-testid="motion-apart"])')).toHaveCount(1);
  const top = (): Promise<number> => page.evaluate(() => (window as unknown as { __sketchStudio: { poses(): Record<string, readonly number[]> } }).__sketchStudio.poses().figure?.[11] ?? 0);
  await page.getByTestId('motion-turn').fill(String(Math.PI));
  await expect(page.getByTestId('motion-value-turn')).toHaveText('180°');
  await expect.poll(top, { timeout: 20_000 }).toBeCloseTo(10, 1);
  await page.getByTestId('motion-turn').fill('0');
  await expect.poll(top).toBeCloseTo(0, 1);
  expect(errors).toEqual([]);
});

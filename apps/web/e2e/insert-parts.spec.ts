// Bought parts by hand: click the holes, and real screws, nuts and bearings go in, as one line of the program.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickFace, clickWorld, open, visibleWall, waitIdle } from './pattern-helpers';

const PLATE = `model("Plate")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (60, 40))
}
plate = extrude(s, distance: 8 mm)
spots = sketch(on: plate.top) {
  a = point((-15, 0))
  b = point((15, 0))
}
holes = hole([spots.a, spots.b], diameter: 4.5 mm, through: true)
`;
const text = (page: Page) => page.getByTestId('program-text');

test('screws and nuts go into the holes that are clicked', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(PLATE);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();

  await page.getByTestId('new-standard-part').click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await settleCamera(page);
  for (const [i, x] of [-15, 15].entries()) {
    await clickWorld(page, await visibleWall(page, x, 0, 2.25, [7, 6, 5, 4]));
    await expect(page.getByTestId('insert-count')).toHaveText(`(${i + 1} picked)`);
  }
  // Proposed from the hole: 4.5 mm wide is an M4, and 8 mm deep with a nut behind it is 12 mm long.
  await expect(page.getByTestId('field-insert-size')).toHaveValue('M4');
  await expect(page.getByTestId('field-insert-length')).toHaveValue('12 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  await page.getByTestId('new-standard-part').click();
  await page.getByTestId('field-insert-part').selectOption('nut');
  await settleCamera(page);
  await expect(page.getByTestId('dialog-name')).toHaveValue('Nut 1');
  await clickWorld(page, await visibleWall(page, 15, 0, 2.25, [7, 6, 5, 4]));
  await expect(page.getByTestId('field-insert-size')).toHaveValue('M4');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  // Everything is in view again, and undo takes the nut away as one step.
  await expect(page.locator('[data-testid^="body-visible-"]')).toHaveCount(3);
  await expect(page.locator('[data-testid^="body-visible-"][aria-pressed="true"]')).toHaveCount(0);
  expect(await bodyVolumes(page)).toHaveLength(3);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/screw\("M4", length: 12 mm, at: \[\(-15 mm, 0 mm, 8 mm\), \(15 mm, 0 mm, 8 mm\)\]/);
  await expect(text(page)).toHaveValue(/nut\("M4", at: \(15 mm, 0 mm, 0 mm\), facing: -Z/);
  await page.getByTestId('undo-button').click();
  await expect(text(page)).not.toHaveValue(/nut\(/);
  await expect(text(page)).toHaveValue(/screw\(/);
  expect(errors).toEqual([]);
});

const WALL = `model("Wall")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (90, 70))
}
plate = extrude(s, distance: 6 mm)
`;

for (const [size, holes] of [['NEMA17', 5], ['28BYJ-48', 3], ['SG90', 3]] as const) {
  test(`a ${size} goes on the face that is clicked, and its holes into the wall`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors = await open(page);
    await page.getByTestId('program-toggle').click();
    await text(page).fill(WALL);
    await text(page).press('ControlOrMeta+Enter');
    await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
    await waitIdle(page);
    await page.getByTestId('program-toggle').click();
    const before = (await bodyVolumes(page))[0]!;
    await page.getByTestId('new-standard-part').click();
    await page.getByTestId('field-insert-part').selectOption('motor');
    await page.getByTestId('field-insert-size').selectOption(size);
    await settleCamera(page);
    // A face can be picked once its index is built, a moment after the body appears.
    const spot: [number, number, number] = [20, -15, 6];
    await expect.poll(() => page.evaluate((p) => {
      const hook = (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number }; pickCanvas(x: number, y: number): { kind: string } | null } }).__sketchStudio;
      const c = hook.project(p);
      return hook.pickCanvas(c.x, c.y)?.kind;
    }, spot)).toBe('face');
    await clickWorld(page, spot);
    await expect(page.getByTestId('motor-note')).toBeVisible();
    await page.getByTestId('field-motor-a').fill('5 mm');
    await page.getByTestId('field-motor-turn').fill('90 deg');
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
    await waitIdle(page);
    expect(Math.min(...(await bodyVolumes(page)).filter((v) => v > before * 0.5))).toBeLessThan(before);
    await page.getByTestId('program-toggle').click();
    const program = await text(page).inputValue();
    expect(program).toMatch(new RegExp(`motor\\("${size}"`));
    expect(program.match(/circle\(/g)?.length).toBe(size === 'SG90' ? holes - 1 : holes);
    // One step for the user: undo takes the motor and its holes away together.
    await page.getByTestId('undo-button').click();
    await expect(text(page)).toHaveValue(WALL);
    expect(errors).toEqual([]);
  });
}

for (const [words, id, bodies] of [['60 mm fader', 'fader-60mm', 'cut'], ['raspberry', 'raspberry-pi-pico', 'join']] as const) {
  test(`${id} is found in the library and goes on the face that is clicked`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors = await open(page);
    await page.getByTestId('program-toggle').click();
    await text(page).fill(WALL.replace('6 mm', '3 mm'));
    await text(page).press('ControlOrMeta+Enter');
    await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
    await waitIdle(page);
    await page.getByTestId('program-toggle').click();
    await page.getByTestId('new-standard-part').click();
    await page.getByTestId('field-insert-part').selectOption('part');
    await page.getByTestId('field-insert-search').fill(words);
    // A list with several lines in view, not one squashed line.
    expect((await page.getByTestId('field-insert-library').boundingBox())!.height).toBeGreaterThan(120);
    await page.getByTestId('field-insert-library').selectOption(id);
    await expect(page.getByTestId('library-note')).toContainText('Where its sizes come from');
    await settleCamera(page);
    const spot: [number, number, number] = [20, -15, 3];
    await expect.poll(() => page.evaluate((p) => {
      const hook = (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number }; pickCanvas(x: number, y: number): { kind: string } | null } }).__sketchStudio;
      const c = hook.project(p);
      return hook.pickCanvas(c.x, c.y)?.kind;
    }, spot)).toBe('face');
    await clickWorld(page, spot);
    await expect(page.getByTestId('motor-note')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
    await waitIdle(page);
    expect(await bodyVolumes(page)).toHaveLength(2);
    await page.getByTestId('program-toggle').click();
    const program = await text(page).inputValue();
    expect(program).toContain(`part("${id}"`);
    expect(program).toContain(`${bodies}: plate`);
    await page.getByTestId('undo-button').click();
    await expect(text(page)).toHaveValue(WALL.replace('6 mm', '3 mm'));
    expect(errors).toEqual([]);
  });
}

test('a lid is screwed into a brass insert, with the hole, the insert and the bolt made by hand', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(`model("Box")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (60, 40))
}
block = extrude(s, distance: 15 mm)
spots = sketch(on: block.top) {
  a = point((0, 0))
}
`);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();

  // The Hole tool knows the hole: narrower than the insert, and 1 mm deeper.
  await page.getByTestId('new-hole').click();
  await page.getByTestId('field-hole-size').selectOption('M3');
  await page.getByTestId('field-hole-fit').selectOption('insert');
  await expect(page.getByTestId('field-diameter')).toHaveValue('4 mm');
  await expect(page.getByTestId('hole-size-note')).toContainText('narrow on purpose');
  if (await page.getByTestId('hole-points-count').textContent() === '(0 picked)') await page.getByTestId(/^hole-point-/).first().click();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  await page.getByTestId('new-standard-part').click();
  await page.getByTestId('field-insert-part').selectOption('insert');
  await settleCamera(page);
  await clickWorld(page, await visibleWall(page, 0, 0, 2, [14.5, 14, 13.5, 13]));
  await expect(page.getByTestId('insert-count')).toHaveText('(1 picked)');
  await expect(page.getByTestId('field-insert-size')).toHaveValue('M3');
  await expect(page.getByTestId('insert-note')).toHaveCount(0);
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);

  // A lid on top, from the program; the screw is then proposed to end in the insert.
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/diameter: 4 mm, depth: 6\.7 mm/);
  await expect(text(page)).toHaveValue(/insert\("M3", at: \(0 mm, 0 mm, 15 mm\)/);
  await text(page).fill(`${await text(page).inputValue()}
lid_plane = plane(XY, offset: 15 mm)
lid_sketch = sketch(on: lid_plane) {
  r = rect(center: (0, 0), size: (60, 40))
  h = circle(center: (0, 0), diameter: 3.4 mm)
}
lid = extrude(lid_sketch, distance: 3 mm)
`);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(3);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('new-standard-part').click();
  await settleCamera(page);
  await clickFace(page, [-1.7 * Math.SQRT1_2, 1.7 * Math.SQRT1_2, 17.3]);
  await expect(page.getByTestId('insert-under')).toContainText('M3');
  await expect(page.getByTestId('field-insert-size')).toHaveValue('M3');
  await expect(page.getByTestId('field-insert-length')).toHaveValue('8 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  expect(await bodyVolumes(page)).toHaveLength(4);
  expect(errors).toEqual([]);
});

// A wedge whose top leans, with a hole square to that face.
const WEDGE = `model("Wedge")
s = sketch(on: XZ) {
  a = path((-20, 0), (20, 0), (20, 20), (-20, 40))
}
wedge = extrude(s, distance: 30 mm)
spot = sketch(on: wedge.side(a_3)) {
  c = circle(center: (-15, 12), diameter: 6.6)
}
bore = extrude(spot, distance: 12 mm, cut: wedge)
`;

/** A point of the wall of that hole that is in view. The middle of its rim is at (1.27, -15, 29.37), and the face looks along (1, 0, 2). */
async function slantedWall(page: Page): Promise<[number, number, number]> {
  let found: [number, number, number] | null = null;
  await expect.poll(async () => {
    found = await page.evaluate(() => {
      const hook = (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number }; pickCanvas(x: number, y: number): { kind: string; key?: string } | null } }).__sketchStudio;
      const at = (p: number[]) => { const c = hook.project(p); return hook.pickCanvas(c.x, c.y); };
      const [nx, nz] = [1 / Math.sqrt(5), 2 / Math.sqrt(5)];
      const top = at([1.27 - 8 * nz, -15, 29.37 + 8 * nx])?.key;
      for (const deep of [1, 2, 3]) for (let deg = 0; deg < 360; deg += 10) {
        const [c, d] = [3.3 * Math.cos((deg * Math.PI) / 180), 3.3 * Math.sin((deg * Math.PI) / 180)];
        const p: [number, number, number] = [1.27 - d * nz - deep * nx, -15 + c, 29.37 + d * nx - deep * nz];
        const item = at(p);
        if (top && item?.kind === 'face' && item.key !== top) return p;
      }
      return null;
    });
    return found !== null;
  }, { timeout: 10_000 }).toBe(true);
  return found!;
}

test('a screw goes into a hole on a slanted face, square to that face', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(WEDGE);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(1);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('new-standard-part').click();
  await settleCamera(page);
  await clickWorld(page, await slantedWall(page));
  await expect(page.getByTestId('insert-count')).toHaveText('(1 picked)');
  await expect(page.getByTestId('field-insert-size')).toHaveValue('M6');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  expect(await bodyVolumes(page)).toHaveLength(2);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/screw\("M6", [^\n]*at: \w+\.p1/);
  // One undo takes the screw and its sketch away.
  await page.getByTestId('undo-button').click();
  await expect(text(page)).not.toHaveValue(/screw\(|p1/);
  expect(errors).toEqual([]);
});

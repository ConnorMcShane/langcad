// Joints by hand: click the part and what holds it, and the bar at the foot of the view moves it. Each joint is one line of the program.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickWorld, open, waitIdle } from './pattern-helpers';

const PARTS = `model("Peg and block")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (60, 40))
  bore = circle(center: (0, 0), diameter: 16 mm)
}
block = extrude(s, distance: 6 mm)
p = sketch(on: XY) {
  rod = circle(center: (0, 0), diameter: 15 mm)
}
peg = extrude(p, distance: 20 mm)
`;
const text = (page: Page) => page.getByTestId('program-text');
type V3 = [number, number, number];

async function clickFace(page: Page, spot: V3): Promise<void> {
  await expect.poll(() => page.evaluate((p) => {
    const hook = (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number }; pickCanvas(x: number, y: number): { kind: string } | null } }).__sketchStudio;
    const c = hook.project(p);
    return hook.pickCanvas(c.x, c.y)?.kind;
  }, spot)).toBe('face');
  await clickWorld(page, spot);
}
const done = async (page: Page): Promise<void> => {
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('joint-dialog')).toHaveCount(0, { timeout: 20_000 });
  await waitIdle(page);
};

test('a hinge is made by two clicks, changed to a slider, and removed', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(PARTS);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(2);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();

  await page.getByTestId('new-joint').click();
  await settleCamera(page);
  await clickFace(page, [7.5 * Math.SQRT1_2, -7.5 * Math.SQRT1_2, 14]);
  await expect(page.getByTestId('field-joint-body')).toHaveValue('peg');
  await clickFace(page, [20, -14, 6]);
  await expect(page.getByTestId('field-joint-other')).toHaveValue('block');
  await page.getByTestId('field-joint-round').uncheck();
  await page.getByTestId('field-joint-to').fill('120 deg');
  await done(page);
  await expect(page.getByTestId('motion-peg_hinge')).toBeVisible();
  await page.getByTestId('motion-peg_hinge').fill('1');
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(`${PARTS}peg_hinge = hinge(peg, on: block, axis: peg.side(rod), to: 120 deg)\n`);

  await page.getByTestId('new-joint').click();
  await page.getByTestId('joint-change-peg_hinge').click();
  await expect(page.getByTestId('field-joint-to')).toHaveValue('120 deg');
  await page.getByTestId('field-joint-kind').selectOption('slider');
  await page.getByTestId('field-joint-way').selectOption('Z');
  await page.getByTestId('field-joint-to').fill('9 mm');
  await done(page);
  await expect(text(page)).toHaveValue(`${PARTS}peg_hinge = slider(peg, on: block, along: Z, to: 9 mm)\n`);

  await page.getByTestId('new-joint').click();
  await page.getByTestId('joint-remove-peg_hinge').click();
  await expect(text(page)).toHaveValue(PARTS);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('joint-dialog')).toHaveCount(0);
  await page.getByTestId('undo-button').click();
  await expect(text(page)).toHaveValue(/slider\(/);
  expect(errors).toEqual([]);
});

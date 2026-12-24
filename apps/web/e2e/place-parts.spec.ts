// Two parts that are clicked go together: a peg in the hole of a block, first in line with it, then face on face.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { bodyVolumes, clickWorld, open, waitIdle } from './pattern-helpers';

const PARTS = `model("Peg and block")
s = sketch(on: XY) {
  r = rect(center: (20, 0), size: (50, 40))
  bore = circle(center: (25, 0), diameter: 20 mm)
}
block = extrude(s, distance: 6 mm)
p = sketch(on: XY) {
  rod = circle(center: (-25, -10), diameter: 16 mm)
}
peg = extrude(p, distance: 12 mm)
`;
const text = (page: Page) => page.getByTestId('program-text');
type V3 = [number, number, number];

/** Clicks a point of a face once the view can pick a face there. */
async function clickFace(page: Page, spot: V3): Promise<void> {
  await expect.poll(() => page.evaluate((p) => {
    const hook = (window as unknown as { __sketchStudio: { project(p: number[]): { x: number; y: number }; pickCanvas(x: number, y: number): { kind: string } | null } }).__sketchStudio;
    const c = hook.project(p);
    return hook.pickCanvas(c.x, c.y)?.kind;
  }, spot)).toBe('face');
  await clickWorld(page, spot);
}

test('two parts that are clicked go together, and the step can be changed', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await text(page).fill(PARTS);
  await text(page).press('ControlOrMeta+Enter');
  await expect.poll(async () => (await bodyVolumes(page)).length, { timeout: 20_000 }).toBe(2);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();

  await page.getByTestId('new-place').click();
  await expect(page.getByTestId('place-next')).toContainText('part that moves');
  await settleCamera(page);
  await clickFace(page, [-25 + 8 * Math.SQRT1_2, -10 - 8 * Math.SQRT1_2, 7]);
  await expect(page.getByTestId('place-next')).toHaveText('Now click a round face on the other part.');
  await clickFace(page, [25 - 10 * Math.SQRT1_2, 10 * Math.SQRT1_2, 4]);
  // The result shows at once, and the other pair is offered.
  await expect(page.getByTestId('view-result')).toBeChecked();
  await page.getByTestId('place-more').click();
  await settleCamera(page);
  await clickFace(page, [-25, -10, 12]);
  await clickFace(page, [5, -12, 6]);
  await expect(page.getByTestId('place-does').locator('li')).toHaveCount(2);
  await page.getByTestId('field-place-gap').fill('2 mm');
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
  await expect(text(page)).toHaveValue(/place\(peg, face: peg\.top, on: block\.top, gap: 2 mm, axis: peg\.side\(rod\), around: block\.side\(bore\)\)/);

  // Opened again, it has its faces, and it can put a copy there.
  await page.getByRole('button', { name: /^Place 1/ }).first().dblclick();
  await expect(page.getByTestId('face-count')).toHaveText('(4 picked)');
  await expect(page.getByTestId('field-place-gap')).toHaveValue('2 mm');
  await page.getByTestId('field-place-copy').check();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0, { timeout: 30_000 });
  await waitIdle(page);
  expect(await bodyVolumes(page)).toHaveLength(3);
  await expect(text(page)).toHaveValue(/copy: true\)/);
  expect(errors).toEqual([]);
});

// One step can make several loose pieces: two pegs from one sketch. Their tops have one name. A click takes the peg that was clicked.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { pressTool } from './support/tools';

const PEGS = 'model("Pegs")\ns = sketch(on: XY) {\n  a = rect(center: (-20, 0), size: (16, 16))\n  b = rect(center: (20, 0), size: (16, 16))\n}\npegs = extrude(s, distance: 12 mm)\n';
const PEG = 16 * 16 * 12;

interface Studio {
  __sketchStudio: { project(p: number[]): { x: number; y: number }; bodies(): Record<string, { volume: number }>; modelling(): { busy: boolean } };
  __sketchMode: { planeToPixel(p: { x: number; y: number }): { x: number; y: number } | null; frame(): { origin: number[]; normal: number[] } | null };
}
const volume = (page: Page) => page.evaluate(() => Object.values((window as unknown as Studio).__sketchStudio.bodies()).reduce((a, b) => a + b.volume, 0));

async function pegs(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('program-text').fill(PEGS);
  await page.getByTestId('program-apply').click();
  await expect.poll(() => volume(page)).toBeCloseTo(2 * PEG, 1);
  await page.getByTestId('program-toggle').click();
  await settleCamera(page);
}

async function clickTop(page: Page, x: number): Promise<void> {
  const box = (await page.getByTestId('viewport-canvas').boundingBox())!;
  const at = await page.evaluate((p) => (window as unknown as Studio).__sketchStudio.project(p), [x, 0, 12]);
  await page.mouse.click(box.x + at.x, box.y + at.y);
}

for (const x of [-20, 20]) {
  test(`the peg at x = ${x} is hollowed, thickened and drawn on by a click on its top`, async ({ page }) => {
    await pegs(page);
    // A room of 14 x 14 mm, 11 mm deep.
    await pressTool(page, 'new-shell');
    await clickTop(page, x);
    await page.getByTestId('field-thickness').fill('1 mm');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect.poll(() => volume(page)).toBeCloseTo(2 * PEG - 14 * 14 * 11, 1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => volume(page)).toBeCloseTo(2 * PEG, 1);

    await pressTool(page, 'new-thicken');
    await clickTop(page, x);
    await page.getByTestId('field-thickness').fill('2 mm');
    await expect(page.getByTestId('dialog-preview-ok')).toBeVisible();
    await page.getByTestId('dialog-ok').click();
    await expect.poll(() => volume(page)).toBeCloseTo(2 * PEG + 16 * 16 * 2, 1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => volume(page)).toBeCloseTo(2 * PEG, 1);

    await page.getByTestId('sketch-start').click();
    await clickTop(page, x);
    await expect.poll(() => page.evaluate(() => (window as unknown as Studio).__sketchMode?.frame()?.origin.map((v) => Math.round(v)) ?? null)).toEqual([0, 0, 12]);
    // A sketch on a face keeps the zero point of the part. A circle in the middle of the peg, kept in the program as a sketch on this peg.
    await settleCamera(page);
    await page.keyboard.press('c');
    for (const p of [{ x, y: 0 }, { x: x + 4, y: 0 }]) {
      const at = (await page.evaluate((q) => (window as unknown as Studio).__sketchMode.planeToPixel(q), p))!;
      await page.mouse.move(at.x, at.y);
      await page.mouse.click(at.x, at.y);
    }
    await page.keyboard.press('Escape');
    await page.getByTestId('sketch-finish').click();
    await expect(page.getByTestId('sketch-box')).toHaveCount(0);
    await page.getByTestId('program-toggle').click();
    await expect(page.getByTestId('program-text')).toHaveValue(new RegExp(`sketch\\(on: faces\\(pegs\\.top, near: \\(${x}, 0, 12\\)\\)`));
  });
}

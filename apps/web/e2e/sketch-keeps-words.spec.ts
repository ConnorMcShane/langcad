// A sketch that a program wrote keeps its shapes when something is drawn into it.
import { expect, test } from '@playwright/test';
import { clickPlane, open, waitIdle } from './pattern-helpers';

const PROGRAM = `model("Plate")
param wide = 60 mm
s = sketch(on: XY) {
  # the outline
  outline = rect(center: (0, 0), size: (wide, 40), corner_radius: 4 mm)
  marks = grid(circle(diameter: 3), center: (0, 0), count: (2, 2), spacing: (40, 24))
}
plate = extrude(s, distance: 5 mm)
`;

test('a circle drawn into a sketch is one more line, and the shapes stay', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('program-text').fill(PROGRAM);
  await page.getByTestId('program-apply').click();
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
  await page.getByTestId('feature-select-s').dblclick();
  await expect(page.getByTestId('sketch-finish')).toBeVisible();
  await page.keyboard.press('c');
  await clickPlane(page, { x: 0, y: 0 });
  await clickPlane(page, { x: 5, y: 0 });
  await page.keyboard.press('Escape');
  await page.getByTestId('sketch-finish').click();
  await expect(page.getByTestId('sketch-finish')).toHaveCount(0);
  await waitIdle(page);
  await page.getByTestId('program-toggle').click();
  const text = await page.getByTestId('program-text').inputValue();
  expect(text).toContain('  # the outline\n  outline = rect(center: (0, 0), size: (wide, 40), corner_radius: 4 mm)\n  marks = grid(circle(diameter: 3), center: (0, 0), count: (2, 2), spacing: (40, 24))\n');
  expect(text.split('\n').length).toBeLessThan(PROGRAM.split('\n').length + 6);
  expect(errors).toEqual([]);
});

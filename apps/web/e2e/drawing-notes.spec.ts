// Your own sizes and notes on a drawing: added with clicks on the sheet, moved, kept by the program, and taken out.
import { expect, test, type Page } from '@playwright/test';
import { pressTool } from './support/tools';

/** Clicks a place of the front view, in mm of the part from its lower left corner. */
async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const p = await page.frameLocator('[data-testid="drawing-page"]').locator('svg[data-body]').first().evaluate((el, [u, v]) => {
    const svg = el as unknown as SVGSVGElement;
    const g = svg.querySelector<SVGGElement>('g[data-view="front"]')!;
    const n = (k: string): number => Number(g.getAttribute(`data-${k}`));
    const m = svg.getScreenCTM()!;
    const [a, b] = [n('x') + u! * n('scale'), n('y') - v! * n('scale')];
    return [m.a * a + m.e, m.d * b + m.f] as const;
  }, [x, y]);
  const box = (await page.getByTestId('drawing-page').boundingBox())!;
  await page.mouse.click(box.x + p[0], box.y + p[1]);
}

test('a size and a note go on the sheet with clicks, and are taken out again', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sample part' }).click();
  await expect(page.locator('[data-testid^="body-select-"]').first()).toBeVisible();
  await pressTool(page, 'drawing-tool');
  const sheet = page.frameLocator('[data-testid="drawing-page"]');
  await expect(sheet.locator('svg[data-body]')).toBeVisible();

  await page.getByTestId('sheet-size').click();
  // Near the corners is enough.
  await clickAt(page, 0.4, 0.4);
  await clickAt(page, 39.6, 0.4);
  await clickAt(page, 20, 8);
  await expect(sheet.locator('g[data-mark="0"] text')).toHaveText('40');

  await page.getByTestId('sheet-note').click();
  await clickAt(page, 20, 20);
  await clickAt(page, 24, 26);
  await page.getByTestId('sheet-words').fill('Sand this face');
  await page.getByTestId('sheet-words').press('Enter');
  await expect(sheet.locator('g[data-mark="1"] text')).toHaveText('Sand this face');
  await page.screenshot({ path: process.env.SHEET_SHOT ?? 'test-results/drawing-notes.png' });

  await sheet.locator('g[data-mark="1"] text').click();
  await page.getByTestId('sheet-remove').click();
  await expect(sheet.locator('g[data-mark="1"]')).toHaveCount(0);
  await expect(sheet.locator('g[data-mark="0"]')).toHaveCount(1);

  const before = (await sheet.locator('g[data-mark="0"] text').boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2, before.y + 60, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => ((await sheet.locator('g[data-mark="0"] text').boundingBox())?.y ?? 0) - before.y).toBeGreaterThan(25);
  await expect(sheet.locator('g[data-mark="0"] text')).toHaveText('40');
});

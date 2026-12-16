// Ticking a region row in the extrude dialog. Regions of sketches other than the one in use sit behind the
// "Other sketches (n)" fold, so the fold is opened first when the row is inside it.

import type { Page } from '@playwright/test';

export async function checkRegion(page: Page, testId: string): Promise<void> {
  const others = page.getByTestId('region-others');
  if ((await others.count()) > 0 && !(await others.evaluate((d) => (d as HTMLDetailsElement).open))) {
    await others.locator('summary').click();
  }
  await page.getByTestId(testId).check();
}

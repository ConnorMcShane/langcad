// Starts a part tool by its test id, from the bar or from More: which tools stand on the bar is a choice of the user.
import type { Page } from '@playwright/test';

export async function pressTool(page: Page, testId: string): Promise<void> {
  const tool = page.getByTestId(testId);
  if (!(await tool.isVisible())) await page.getByTestId('toolbar-more').click();
  await tool.click();
}

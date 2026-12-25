// Starts a part tool by its test id, from the bar, from the arrow beside its button, or from More: which tools stand on the bar is a
// choice of the user.
import type { Page } from '@playwright/test';

/** The button whose arrow opens the menu with this tool, for a tool that is one of several methods. */
const familyOf = (testId: string): string | undefined =>
  testId === 'new-loft' || testId === 'new-helix' ? 'new-sweep' : /^(new-(?:sweep|combine|pattern))-/.exec(testId)?.[1];

export async function pressTool(page: Page, testId: string): Promise<void> {
  const tool = page.getByTestId(testId);
  if (!(await tool.isVisible())) {
    const arrow = page.getByTestId(`${familyOf(testId) ?? ''}-menu`);
    await ((await arrow.isVisible()) ? arrow : page.getByTestId('toolbar-more')).click();
  }
  await tool.click();
}

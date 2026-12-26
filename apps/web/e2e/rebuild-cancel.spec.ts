// Cancel for a rebuild that runs long. The kernel is held (a development hook) so the rebuild outlasts the Cancel
// button's delay. Cancel restarts the kernel once, keeps the last completed model on screen, and Rebuild builds again.

import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

interface Hook {
  modelling(): { busy: boolean; kernelRestarts: number; rebuildCancelled: boolean; status: string };
  bodies(): Record<string, { bounds: { max: [number, number, number] } | null }>;
  holdKernel(ms: number): void;
}

const hookCall = <T>(page: Page, fn: (h: Hook) => T) =>
  page.evaluate((src) => {
    const h = (window as unknown as { __sketchStudio: Hook }).__sketchStudio;
    return new Function('h', `return (${src})(h);`)(h);
  }, fn.toString()) as Promise<T>;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error' && msg.type() !== 'warning') return;
    if (/GL Driver Message/.test(msg.text())) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.goto('/');
  await expect(page.getByTestId('viewport-canvas')).toBeVisible();
  await expect(page.getByTestId('sample-part')).toBeEnabled();
  return errors;
}

async function topOf(page: Page): Promise<number> {
  return hookCall(page, (h) => h.bodies().f1!.bounds!.max[2]);
}

test('Cancel stops a long rebuild, restarts the kernel once, keeps the last model, and Rebuild builds again', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('sample-part').click();
  await expect.poll(() => hookCall(page, (h) => h.modelling().status)).toBe('ok');
  await expect.poll(() => hookCall(page, (h) => h.modelling().busy)).toBe(false);
  expect(await topOf(page)).toBeCloseTo(20, 3);

  await hookCall(page, (h) => h.holdKernel(1500));
  const field = page.getByTestId('param-expr-depth');
  await field.fill('40 mm');
  await field.press('Enter');

  // The Cancel button appears only after the rebuild has run for a second.
  const cancel = page.getByTestId('cancel-rebuild');
  await expect(cancel).toBeVisible({ timeout: 10_000 });
  await cancel.click();
  await hookCall(page, (h) => h.holdKernel(0));

  await expect(page.getByTestId('rebuild-status')).toContainText('Rebuild cancelled');
  await expect.poll(() => hookCall(page, (h) => h.modelling().busy)).toBe(false);
  // One Cancel is one restart. The crash the restart causes is not counted a second time.
  expect(await hookCall(page, (h) => h.modelling().kernelRestarts)).toBe(1);
  // The last completed model is still shown: the body is the old depth.
  expect(await topOf(page)).toBeCloseTo(20, 3);
  await expect(page.getByTestId('part-status')).toContainText('The part of the app that builds shapes was restarted 1 time.');

  // Rebuild builds the document again, at the new depth.
  await page.getByTestId('rebuild-button').click();
  await expect.poll(() => topOf(page), { timeout: 20_000 }).toBeCloseTo(40, 3);
  await expect(page.getByTestId('rebuild-status')).toHaveCount(0);
  expect(errors).toEqual([]);
});

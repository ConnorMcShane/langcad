// Temporary probe (not committed): opening time and the sample's first solid.
import { writeFileSync, appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const OUT = process.env.TIMING_OUT ?? '/private/tmp/claude-501/s/468759476169/scratchpad/timing.txt';

test('opening and sample timing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('timing-init')) {
      window.localStorage.clear();
      window.sessionStorage.setItem('timing-init', '1');
    }
  });
  const t0 = Date.now();
  await page.goto('/');
  await expect(page.getByTestId('project-name')).toBeVisible();
  const tName = Date.now() - t0;
  await expect(page.getByTestId('save-status')).toHaveText('Saved', { timeout: 60_000 });
  const tOpen = Date.now() - t0;
  const tc = Date.now();
  await page.getByTestId('sample-part').click();
  await expect.poll(async () => Object.keys(await page.evaluate(() => (window as any).__sketchStudio.bodies())).length, { timeout: 120_000 }).toBeGreaterThan(0);
  const tSolid = Date.now() - tc;
  const tSolidFromLoad = Date.now() - t0;
  appendFileSync(OUT, JSON.stringify({ tag: process.env.TIMING_TAG ?? '', tName, tOpen, tSolidAfterClick: tSolid, tSolidFromLoad }) + '\n');
  writeFileSync('/dev/null', '');
});

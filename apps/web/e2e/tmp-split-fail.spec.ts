// Temporary probe (not committed): a split made by a plane 5 mm up, then the extrude is shortened to 4 mm below the plane.
import { appendFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { bodyVolumes, makeBlock, open } from './pattern-helpers';

const SHOTS = '/private/tmp/claude-501/s/468759476169/scratchpad/split-fail/';
const LOG = `${SHOTS}probe.txt`;
const log = (s: string) => appendFileSync(LOG, `${s}\n`);

async function probeState(page: Page): Promise<string> {
  return Promise.race([
    page.evaluate(() => {
      const w = window as any;
      const m = w.__sketchStudio.modelling();
      return JSON.stringify({ busy: m.busy, status: m.status, vol: Object.values(w.__sketchStudio.bodies()).map((b: any) => Math.round(b.volume)) });
    }),
    new Promise<string>((res) => setTimeout(() => res('NO ANSWER within 5 s'), 5000)),
  ]).catch((e) => `error: ${String(e).slice(0, 120)}`);
}

test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(240_000);

test('a split made, then the extrude shortened under its plane', async ({ page }) => {
  await open(page);
  await makeBlock(page);
  await page.getByTestId('new-plane').click();
  await page.getByTestId('plane-distance').fill('5 mm');
  await page.getByTestId('plane-ok').click();
  await expect(page.getByTestId('plane-dialog')).toHaveCount(0);
  await page.getByTestId('new-combine-menu').click();
  await page.getByTestId('new-combine-split').click();
  await page.getByRole('button', { name: 'Plane 1', exact: true }).click();
  await page.getByTestId('dialog-ok').click();
  await expect(page.getByTestId('feature-dialog')).toHaveCount(0);
  log(`1 after split: ${JSON.stringify(await bodyVolumes(page))} ${await probeState(page)}`);

  await page.getByRole('button', { name: 'Edit Extrude 1' }).click();
  await expect(page.getByTestId('feature-dialog')).toBeVisible();
  await page.getByTestId('field-distance').fill('4 mm');
  await page.getByTestId('dialog-ok').click();
  for (let i = 1; i <= 8; i++) {
    await page.waitForTimeout(2000);
    log(`t+${2 * i}s dialogs=${await page.getByTestId('feature-dialog').count()} ${await probeState(page)}`);
  }
  await page.screenshot({ path: `${SHOTS}split-extrude-short.png` });
  log(`rows: ${await page.evaluate(() => [...document.querySelectorAll('li[data-testid^="feature-row-"]')].map((li) => `${li.getAttribute('data-testid')}=${li.getAttribute('data-status')}`).join(' '))}`);
});

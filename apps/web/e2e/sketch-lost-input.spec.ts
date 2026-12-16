import { expect, test, type Page } from '@playwright/test';
import { clickAt, openDev, snapshot, valueInput } from './sketch-helpers';

// Lost-input reproduction for the dimension tool: a placing click followed at once by Enter must always create the
// dimension, however slow the page is. The CPU rate comes from SKETCH_CPU_RATE (CDP Emulation.setCPUThrottlingRate).
// On failure the event log (pointer and key events with the focused element and tool state) is printed.

const RATE = Number(process.env.SKETCH_CPU_RATE ?? 1);

async function installLog(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __inputLog: string[] };
    w.__inputLog = [];
    const dev = () => (window as unknown as { __sketchDev?: { view(): { toolName: string; stage: string; valueBox: unknown } | null; snapshot(): { constraints: unknown[] } | null } }).__sketchDev;
    const state = () => {
      const d = dev();
      const v = d?.view();
      const s = d?.snapshot();
      const active = document.activeElement as HTMLElement | null;
      return `tool=${v?.toolName} stage=${v?.stage} box=${v?.valueBox ? 'y' : 'n'} dims=${(s?.constraints ?? []).length} focus=${active?.tagName}${active?.dataset?.testid ? '#' + active.dataset.testid : ''}`;
    };
    const t0 = performance.now();
    for (const type of ['pointerdown', 'pointerup', 'click', 'keydown'] as const) {
      window.addEventListener(type, (e) => {
        const key = type === 'keydown' ? (e as KeyboardEvent).key : '';
        w.__inputLog.push(`${(performance.now() - t0).toFixed(0)}ms ${type}${key ? ' ' + key : ''} ${state()}`);
      }, true);
    }
  });
}

test('a placed dimension followed at once by Enter is always created', async ({ page }) => {
  test.setTimeout(120000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  await installLog(page);
  await openDev(page);
  const before = ((await snapshot(page))?.constraints ?? []).length;
  await page.keyboard.press('d');
  // The top edge l3 has no length size in the sample. (The bottom edge l1 has one: it is opened for editing, not added to.)
  await clickAt(page, { x: 30, y: 30 });
  await clickAt(page, { x: 30, y: 44 });
  await page.keyboard.press('Enter');
  const after = async () => ((await snapshot(page))?.constraints ?? []).length;
  if (process.env.SKETCH_IMMEDIATE) expect(await after()).toBe(before + 1);
  try {
    await expect.poll(after, { timeout: 5000 }).toBe(before + 1);
  } catch (err) {
    const log = await page.evaluate(() => (window as unknown as { __inputLog: string[] }).__inputLog.join('\n'));
    console.log(`LOST-INPUT rate=${RATE}\n${log}`);
    throw err;
  }
  await expect(valueInput(page)).toHaveCount(0);
});

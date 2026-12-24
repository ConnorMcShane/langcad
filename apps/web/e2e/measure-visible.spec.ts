// Measure is visible (P5-03b) at 1280 px with real clicks. The app starts on the Assistant tab, as a user sees it. Measure
// opens the right panel (if it is folded) on Properties, shows its button pressed, highlights and numbers the picks, shows a
// hint while nothing is picked, and returns to the Assistant tab when it stops.
import { expect, test, type Page } from '@playwright/test';
import { settleCamera } from './camera-wait';
import { clickWorld, makeBlock, open, SHOTS, waitIdle } from './pattern-helpers';

const HINT = 'Click a face, edge or point to measure it. Esc to stop.';

/**
 * The Assistant tab asks the local AI backend for its state on load. No backend runs in this test, so the three calls it
 * makes at start get the replies of a backend with nothing running (no model, no keys). Nothing else is answered.
 */
async function answerIdleAssistantBackend(page: Page): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  await page.route('http://127.0.0.1:5174/api/health', (r) => r.fulfill(json({ status: 'ok', llama: { status: 'stopped' }, keys: { anthropic: 'none', openai: 'none' } })));
  await page.route('http://127.0.0.1:5174/api/providers', (r) =>
    r.fulfill(json({ providers: [{ id: 'llamacpp', displayName: 'Local model', available: false, reason: 'Not running' }, { id: 'anthropic', displayName: 'Anthropic', available: false, reason: 'No key' }, { id: 'openai', displayName: 'OpenAI', available: false, reason: 'No key' }] })),
  );
  await page.route('http://127.0.0.1:5174/api/providers/*/models', (r) => r.fulfill(json({ models: [] })));
  await page.route('http://127.0.0.1:5174/api/llama/status', (r) => r.fulfill(json({ state: { status: 'stopped' }, models: [] })));
}

/** The keys of the picks the viewport highlights as selected. */
async function selectedKeys(page: Page): Promise<string[]> {
  const h = await page.evaluate(() => (window as unknown as { __sketchStudio: { viewport(): { highlights: Record<string, string> } } }).__sketchStudio.viewport().highlights);
  return Object.entries(h)
    .filter(([, state]) => state === 'selected')
    .map(([key]) => key);
}

test('Measure by its button from the Assistant tab: Properties opens, the button is pressed, the picks show, Stop returns to Assistant', async ({ page }) => {
  await answerIdleAssistantBackend(page);
  const errors = await open(page);
  await makeBlock(page);
  await waitIdle(page);
  await page.getByTestId('tab-assistant').click();
  await expect(page.getByTestId('tab-assistant')).toHaveAttribute('aria-selected', 'true');
  await settleCamera(page);

  await page.getByTestId('measure-tool').click();
  await expect(page.getByTestId('measure-tool')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('tab-properties')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('measure-panel')).toBeVisible();
  await expect(page.getByTestId('measure-hint')).toHaveText(HINT);

  await clickWorld(page, [-25, 0, 10]);
  await expect(page.getByTestId('measure-badge-1')).toHaveText('1');
  await expect(page.getByTestId('measure-hint')).toHaveCount(0);
  await expect.poll(() => selectedKeys(page)).toHaveLength(1);

  await clickWorld(page, [0, -30, 10]);
  await expect(page.getByTestId('measure-badge-2')).toHaveText('2');
  await expect.poll(() => selectedKeys(page)).toHaveLength(2);
  await expect(page.getByTestId('measure-relation')).toBeVisible();

  await page.getByTestId('measure-stop').click();
  await expect(page.getByTestId('measure-panel')).toHaveCount(0);
  await expect(page.getByTestId('measure-tool')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('tab-assistant')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('measure-badge-1')).toHaveCount(0);
  await expect.poll(() => selectedKeys(page)).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('M from the Assistant tab with the right panel folded: the panel opens on Properties; Escape returns to Assistant', async ({ page }) => {
  await answerIdleAssistantBackend(page);
  const errors = await open(page);
  await makeBlock(page);
  await waitIdle(page);
  await page.getByTestId('tab-assistant').click();
  await settleCamera(page);
  // Fold the right panel with its own button.
  await page.getByRole('button', { name: 'Hide assistant and properties' }).click();
  await expect(page.locator('.panel-right.is-collapsed')).toBeVisible();

  await page.keyboard.press('m');
  await expect(page.getByTestId('measure-tool')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.panel-right.is-collapsed')).toHaveCount(0);
  await expect(page.getByTestId('tab-properties')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('measure-panel')).toBeVisible();
  await expect(page.getByTestId('measure-hint')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('measure-tool')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('tab-assistant')).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

test('a tab chosen by the user while Measure is on is kept when Measure stops', async ({ page }) => {
  await answerIdleAssistantBackend(page);
  const errors = await open(page);
  await makeBlock(page);
  await waitIdle(page);
  await page.getByTestId('tab-assistant').click();
  await settleCamera(page);
  await page.keyboard.press('m');
  await expect(page.getByTestId('tab-properties')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('tab-assistant').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('measure-tool')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('tab-assistant')).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

for (const theme of ['dark', 'light'] as const) {
  test(`Measure with two picks, ${theme} theme, for review`, async ({ page }) => {
    await answerIdleAssistantBackend(page);
    const errors = await open(page, theme);
    await makeBlock(page);
    await waitIdle(page);
    await page.getByTestId('tab-assistant').click();
    await settleCamera(page);
    await page.getByTestId('measure-tool').click();
    await expect(page.getByTestId('measure-hint')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}p5-03b-measure-hint-${theme}.png` });
    await clickWorld(page, [-25, 0, 10]);
    await clickWorld(page, [0, -30, 10]);
    await expect(page.getByTestId('measure-badge-2')).toHaveText('2');
    await settleCamera(page);
    await page.screenshot({ path: `${SHOTS}p5-03b-measure-picks-${theme}.png` });
    expect(errors).toEqual([]);
  });
}

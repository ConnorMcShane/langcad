import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The plan page (/dev/). Counts are computed here straight from docs/notes/PLAN.md, not from the page's parser, so the
 * page is checked against the file itself.
 */

const PLAN_PATH = fileURLToPath(new URL('../../../docs/notes/PLAN.md', import.meta.url));
const STATUSES = ['live', 'built', 'building', 'engine', 'planned'] as const;
const LABELS: Record<(typeof STATUSES)[number], string> = {
  live: 'In your app',
  built: 'Built, not in your app yet',
  building: 'Being built',
  engine: 'Engine only, no button yet',
  planned: 'Planned',
};

/** Feature rows in the Features section: a table row whose second cell is a status word. */
function featureRowsFromFile(): { name: string; status: string }[] {
  const lines = readFileSync(PLAN_PATH, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === '## Features');
  const rows: { name: string; status: string }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.length === 4 && (STATUSES as readonly string[]).includes(cells[1]!)) {
      rows.push({ name: cells[0]!, status: cells[1]! });
    }
  }
  return rows;
}

async function openPlan(page: Page, width: number, theme: 'dark' | 'light' = 'dark'): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((t) => {
    window.localStorage.setItem('sketch-studio-3d.workspace.v1', JSON.stringify({ state: { theme: t }, version: 0 }));
  }, theme);
  await page.goto('/dev/');
  await expect(page.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
}

test('the plan page counts what is left from docs/notes/PLAN.md', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await openPlan(page, 1440);
  const text = readFileSync(PLAN_PATH, 'utf8');
  const rows = text.slice(text.indexOf('\n## Left to do'), text.indexOf('\n## Releases')).split('\n').filter((l) => l.startsWith('|')).slice(2).map((l) => l.split('|').map((c) => c.trim()));
  const needed = rows.filter((r) => r[1] !== 'Later');
  const steps = new Set(needed.map((r) => r[1])).size;
  await expect(page.getByTestId('left-count')).toHaveText(`${needed.filter((r) => r[3] === 'live').length} of ${needed.length} done, in ${steps} steps`);
  await expect(page.locator('.steps .left-item')).toHaveCount(needed.length);
  const features = featureRowsFromFile();
  const live = features.filter((r) => r.status === 'live').length + needed.filter((r) => r[3] === 'live').length;
  await expect(page.getByTestId('overall')).toHaveText(`${Math.floor((100 * live) / (features.length + needed.length))}%`);
  // The questions come before everything else.
  await expect(page.locator('main > section').first()).toHaveAttribute('id', 'decisions');
  await expect(page.locator('.problems')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an answer is sent once it is chosen, and shown again', async ({ page }) => {
  // The answers of a test must not reach the real file.
  const sent: unknown[] = [];
  await page.route('**/dev/answers', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    const body = route.request().postDataJSON() as object;
    sent.push(body);
    return route.fulfill({ json: { ...body, at: 'now' } });
  });
  await openPlan(page, 1440);
  const note = page.getByLabel('Feedback on the plan or the app');
  await note.fill('More colours please');
  await page.locator('.note-box').getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.note-box').getByRole('status')).toHaveText('Sent.');
  await expect(note).toHaveValue('');
  expect(sent).toEqual([{ id: 'note', text: 'More colours please' }]);
  const first = page.locator('.question').first();
  if ((await first.count()) === 0) return;
  await first.locator('.choice').first().click();
  await expect(first.locator('.choice').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(first.locator('.answered')).toBeVisible();
});

test('the status filter shows only the chosen status', async ({ page }) => {
  await openPlan(page, 1440);
  const rows = featureRowsFromFile();
  const live = rows.filter((r) => r.status === 'live').length;
  await page.getByRole('button', { name: new RegExp(`^${LABELS.live}`) }).click();
  await expect(page.locator('.result-count')).toHaveText(`Showing ${live} of ${rows.length} features Clear filters`);
  await expect(page.locator('.feat-table tbody tr')).toHaveCount(live);
});

test('the text filter narrows the features', async ({ page }) => {
  await openPlan(page, 1440);
  await page.getByPlaceholder('Search the features').fill('helix and threads');
  await expect(page.locator('.feat-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.feat-table tbody tr td').first()).toHaveText('Helix and threads');
});

for (const width of [1440, 1024, 390]) {
  test(`no sideways scrolling at ${width} px`, async ({ page }) => {
    await openPlan(page, width);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

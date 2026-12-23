import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The plan page (/dev/). Counts are computed here straight from docs/PLAN.md, not from the page's parser, so the
 * page is checked against the file itself.
 */

const PLAN_PATH = fileURLToPath(new URL('../../../docs/PLAN.md', import.meta.url));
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

test('the plan page loads at /dev/ with the counts computed from docs/PLAN.md', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  await openPlan(page, 1440);

  const rows = featureRowsFromFile();
  expect(rows.length).toBeGreaterThan(0);
  const expected = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]));
  for (const s of STATUSES) {
    await expect(page.getByTestId(`count-${s}`)).toHaveText(String(expected[s]));
  }
  await expect(page.getByTestId('count-total')).toHaveText(String(rows.length));
  await expect(page.getByRole('heading', { name: 'Features', exact: true })).toBeVisible();
  await expect(page.getByText(LABELS.live, { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('the status filter shows only the chosen status', async ({ page }) => {
  await openPlan(page, 1440);
  const rows = featureRowsFromFile();
  const plannedCount = rows.filter((r) => r.status === 'planned').length;

  await page.getByRole('button', { name: new RegExp(`^${LABELS.planned}`) }).click();
  await expect(page.getByRole('button', { name: new RegExp(`^${LABELS.planned}`) })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status')).toHaveText(`Showing ${plannedCount} of ${rows.length} features Clear filters`);

  const tableRows = page.locator('.feat-table tbody tr');
  await expect(tableRows).toHaveCount(plannedCount);
  for (let i = 0; i < plannedCount; i++) {
    await expect(tableRows.nth(i).locator('td[data-label="Status"]')).toHaveText(LABELS.planned);
  }
});

test('the text filter narrows the features', async ({ page }) => {
  await openPlan(page, 1440);
  await page.getByPlaceholder('Filter by feature, note or release').fill('helix and threads');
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

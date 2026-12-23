import { expect, test } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The Benchmarks page (/benchmarks/). What it must show is read here straight from the stored runs, not through its own code. */
const RUNS = fileURLToPath(new URL('../../../benchmarks/runs/', import.meta.url));

interface Head {
  readonly id: string;
  readonly startedAt: string;
  readonly whole: boolean;
  readonly model: { readonly key: string; readonly label: string };
  readonly versions: { readonly benchmark: string };
  readonly summary: { readonly score: number };
  readonly tasks: readonly { readonly taskId: string; readonly title: string; readonly heldOut: boolean; readonly status: string }[];
}
const heads = readdirSync(RUNS).filter((id) => existsSync(`${RUNS}${id}/head.json`)).map((id) => JSON.parse(readFileSync(`${RUNS}${id}/head.json`, 'utf8')) as Head);
const newest = heads.filter((h) => h.whole).map((h) => h.versions.benchmark).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
const ranked = heads.filter((h) => h.whole && h.versions.benchmark === newest);

test('the leaderboard ranks every model that took the whole benchmark, and leads to its runs', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/benchmarks/');
  await expect(page.getByRole('heading', { level: 1, name: 'Benchmarks' })).toBeVisible();

  const latest = new Map<string, Head>();
  for (const h of [...ranked].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) latest.set(h.model.key, h);
  const rows = page.getByTestId('leaderboard').locator('tbody tr');
  await expect(rows).toHaveCount(latest.size);
  const best = Math.max(...[...latest.values()].map((h) => h.summary.score));
  await expect(rows.first()).toContainText(`${Math.round(best * 100)}%`);

  await rows.first().getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: /Scores over time/ })).toBeVisible();
  await expect(page.getByTestId('run-table')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a task shows its pictures and checks, and what happened in a held-out task stays closed until asked', async ({ page }) => {
  const run = ranked[0]!;
  const open = run.tasks.find((t) => !t.heldOut && t.status !== 'unavailable')!;
  await page.goto(`/benchmarks/#/run/${run.id}/${open.taskId}`);
  const card = page.locator(`#${open.taskId}`);
  await expect(card.getByRole('img', { name: 'The right answer' })).toBeVisible();
  expect(await card.getByRole('img', { name: 'The right answer' }).evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth))).toBeGreaterThan(0);
  await expect(card.getByText(/checks (passed|failed)/)).toBeVisible();

  const held = run.tasks.find((t) => t.heldOut && t.status !== 'unavailable')!;
  const hidden = page.locator(`#${held.taskId}`);
  await hidden.locator('summary').first().click();
  await expect(hidden.getByText('Show what happened in this held-out task')).toBeVisible();
  await expect(hidden.getByText(/checks (passed|failed)/)).toBeHidden();
});

test('two runs are compared task by task', async ({ page }) => {
  await page.goto('/benchmarks/#/runs');
  await expect(page.getByTestId('run-table').locator('tbody tr')).toHaveCount(heads.length);
  await page.getByRole('link', { name: 'Show what changed' }).click();
  await expect(page.getByTestId('compare-facts')).toContainText('Held-out tasks');
  await expect(page.getByTestId('compare-tasks').locator('tbody tr')).not.toHaveCount(0);
});

test('on a narrow screen the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const at of ['#/', '#/runs', `#/run/${ranked[0]!.id}`]) {
    await page.goto(`/benchmarks/${at}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});

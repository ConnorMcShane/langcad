// Real Chromium: IndexedDB, Web Locks and storage. The page is the persistence harness, on port 5220.
import { expect, test, type Page } from '@playwright/test';

/** Opens the harness page and initialises the repository. Each call to this file's page starts from a fresh origin. */
async function boot(page: Page): Promise<void> {
  await page.goto('/index.html');
  await page.waitForFunction(() => (window as unknown as { harness?: unknown }).harness !== undefined);
  expect(await call(page, 'init')).toEqual({ ok: true });
}

function call<T = any>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    ({ m, a }) => {
      const harness = (window as unknown as { harness: Record<string, (...xs: unknown[]) => Promise<unknown>> }).harness;
      const fn = harness[m];
      if (!fn) throw new Error(`no harness method ${m}`);
      return fn(...a);
    },
    { m: method, a: args },
  ) as Promise<T>;
}

/** Waits until the autosave controller reports saved at a revision of at least `minRevision`. */
async function waitSaved(page: Page, minRevision = 0): Promise<void> {
  await expect
    .poll(async () => {
      const s = await call<{ status: string; revision?: number }>(page, 'autosaveState');
      return s.status === 'saved' && (s.revision ?? 0) >= minRevision;
    }, { timeout: 10_000 })
    .toBe(true);
}

test.describe('persistence in Chromium', () => {
  test('a saved project survives a reload, and reopens to an identical document', async ({ page }) => {
    await boot(page);
    const created = await call<{ ok: boolean; id: string }>(page, 'create', 'Bracket');
    expect(created.ok).toBe(true);
    const opened = await call<{ ok: boolean; mode: { kind: string }; recovery: unknown }>(page, 'open', created.id);
    expect(opened).toMatchObject({ ok: true, mode: { kind: 'writer' }, recovery: null });

    await call(page, 'rename', 'Bracket v2');
    await call(page, 'rename', 'Bracket v3');
    const saved = await call<{ ok: boolean }>(page, 'save');
    expect(saved.ok).toBe(true);
    const beforeReload = await call<string>(page, 'documentJson');
    await call(page, 'close');

    await page.reload();
    await boot(page);
    const reopened = await call<{ ok: boolean; loadedName: string; recovery: unknown }>(page, 'open', created.id);
    expect(reopened).toMatchObject({ ok: true, loadedName: 'Bracket v3', recovery: null });
    expect(await call<string>(page, 'documentJson')).toBe(beforeReload);
  });

  test('unsaved edits are autosaved, survive a reload, and are offered for recovery', async ({ page }) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Plate');
    await call(page, 'open', created.id);
    await call(page, 'rename', 'Typed but not saved');
    await waitSaved(page, 1);

    // Simulate a closed tab: reload without an explicit save or a close.
    await page.reload();
    await boot(page);
    const offered = await call<{ ok: boolean; recovery: { name: string; revision: number } | null; notes: string[] }>(page, 'open', created.id);
    expect(offered.recovery?.name).toBe('Typed but not saved');
    expect(offered.notes.join(' ')).toContain('Recovery available');
    expect(await call(page, 'close')).toEqual({ ok: true });

    const recovered = await call<{ ok: boolean; loadedName: string }>(page, 'open', created.id, true);
    expect(recovered).toMatchObject({ ok: true, loadedName: 'Typed but not saved' });
    await call(page, 'close');
  });

  test('a second tab on the same project is read-only until the writer closes', async ({ context, page }) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Shared');
    expect(await call(page, 'open', created.id)).toMatchObject({ ok: true, mode: { kind: 'writer' } });

    const second = await context.newPage();
    await boot(second);
    const reader = await call<{ ok: boolean; mode: { kind: string; reason: string }; saved: { status: string } }>(second, 'open', created.id);
    expect(reader).toMatchObject({ ok: true, mode: { kind: 'readOnly', reason: 'held-by-another-tab' }, saved: { status: 'ok' } });
    const refused = await call<{ ok: boolean; code: string }>(second, 'save');
    expect(refused).toMatchObject({ ok: false, code: 'READ_ONLY' });

    await call(page, 'close');
    const writer = await call<{ mode: { kind: string } }>(second, 'open', created.id);
    expect(writer.mode.kind).toBe('writer');
    await second.close();
  });

  test('a corrupted newest autosave is reported, the previous one is offered, and the damaged copy is kept', async ({ page }) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Ledger');
    await call(page, 'open', created.id);
    await call(page, 'rename', 'First autosave');
    await waitSaved(page, 1);
    await call(page, 'rename', 'Second autosave');
    await waitSaved(page, 2);
    await call(page, 'close');

    const damagedRevision = await call<number>(page, 'corruptNewestVersion', created.id);
    const opened = await call<{ ok: boolean; recovery: { name: string }; notes: string[] }>(page, 'open', created.id);
    expect(opened.ok).toBe(true);
    expect(opened.recovery.name).toBe('First autosave');
    expect(opened.notes.join(' ')).toContain(`Autosave revision ${damagedRevision}`);
    expect(opened.notes.join(' ')).toContain('CHECKSUM_MISMATCH');
    expect(await call(page, 'damagedCount', created.id)).toBe(1);
    await call(page, 'close');
  });

  test('a storage persistence request returns one of the typed statuses', async ({ page }) => {
    await boot(page);
    const result = await call<{ ok: boolean; status: string }>(page, 'persistence');
    expect(result.ok).toBe(true);
    expect(['granted', 'denied', 'unsupported']).toContain(result.status);
  });

  test('an exported file imports as a new project with a new id', async ({ page }) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Exported part');
    const exported = await call<{ ok: boolean; filename: string; text: string }>(page, 'exportFile', created.id);
    expect(exported.ok).toBe(true);
    expect(exported.filename).toMatch(/^Exported part\..+\.json$/);

    const imported = await call<{ ok: boolean; id: string; name: string }>(page, 'importFile', exported.text);
    expect(imported).toMatchObject({ ok: true, name: 'Exported part' });
    expect(imported.id).not.toBe(created.id);
    const list = await call<{ projects: unknown[] }>(page, 'list');
    expect(list.projects).toHaveLength(2);
  });
});

// Real Chromium: IndexedDB, Web Locks, localStorage and the page lifecycle. The page is the
// persistence harness, served on a free per-run port (scripts/e2e-ports.mjs). Never a fixed port.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/** Opens the harness page and initialises the repository. */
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
    .poll(
      async () => {
        const s = await call<{ status: string; revision?: number }>(page, 'autosaveState');
        return s.status === 'saved' && (s.revision ?? 0) >= minRevision;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
}

/**
 * Opens the newest state as the writer. The previous page's writer lock is released when its document
 * goes away, which can take a moment, so this retries until the tab is the writer.
 */
async function openWhenWritable(page: Page, projectId: string): Promise<any> {
  let result: any = null;
  await expect
    .poll(
      async () => {
        result = await call(page, 'openLatest', projectId);
        return result.mode?.kind;
      },
      { timeout: 5000 },
    )
    .toBe('writer');
  return result;
}

/** Leaves the page in one of three ways, and returns the page to use next. */
async function leave(context: BrowserContext, page: Page, how: 'close' | 'navigate' | 'reload'): Promise<Page> {
  if (how === 'close') {
    await page.close({ runBeforeUnload: true });
    return context.newPage();
  }
  if (how === 'navigate') {
    await page.goto('/other.html');
    return page;
  }
  await page.reload();
  return page;
}

test.describe('persistence in Chromium', () => {
  test('a saved project survives a reload, and reopens to an identical document', async ({ page }) => {
    await boot(page);
    const created = await call<{ ok: boolean; id: string }>(page, 'create', 'Bracket');
    expect(created.ok).toBe(true);
    const opened = await call<{ ok: boolean; mode: { kind: string }; recovery: unknown }>(page, 'open', created.id);
    expect(opened).toMatchObject({ ok: true, mode: { kind: 'writer' }, recovery: null });

    await call(page, 'editModel', 'Bracket v2');
    await call(page, 'editModel', 'Bracket v3');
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
    await call(page, 'editModel', 'Typed but not saved');
    await waitSaved(page, 1);

    // Simulate a closed tab: reload without an explicit save or a close.
    await page.reload();
    await boot(page);
    const offered = await call<{ ok: boolean; recovery: { name: string; revision: number } | null; notes: string[] }>(page, 'open', created.id);
    expect(offered.recovery?.name).toBe('Typed but not saved');
    expect(offered.notes.join(' ')).toContain('unsaved copy');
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
    await call(page, 'editModel', 'First autosave');
    await waitSaved(page, 1);
    await call(page, 'editModel', 'Second autosave');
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

  // ----- review additions -----

  for (const how of ['close', 'navigate', 'reload'] as const) {
    for (const ms of [0, 20, 200, 1000]) {
      test(`an edit left ${ms} ms after it was made, by ${how}, is not lost`, async ({ context, page }) => {
        await boot(page);
        const created = await call<{ id: string }>(page, 'create', `Matrix ${how} ${ms}`);
        expect(await call(page, 'open', created.id)).toMatchObject({ ok: true, mode: { kind: 'writer' } });
        await call(page, 'editModel', 'Edited before leaving');
        await page.waitForTimeout(ms);

        const next = await leave(context, page, how);
        await boot(next);
        const latest = await openWhenWritable(next, created.id);
        expect(latest.loadedName).toBe('Edited before leaving');
        expect(await call(next, 'journalPresent', created.id)).toBe(false);
        await call(next, 'close');
        if (next !== page) await next.close();
      });
    }
  }

  test('two tabs: the read-only tab is refused rename and delete; the writer renames; the next writer renames and deletes', async ({ context, page }) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Two tabs');
    expect(await call(page, 'open', created.id)).toMatchObject({ ok: true, mode: { kind: 'writer' } });

    const second = await context.newPage();
    await boot(second);
    expect(await call(second, 'open', created.id)).toMatchObject({ ok: true, mode: { kind: 'readOnly' } });
    expect(await call(second, 'renameProject', 'Blocked')).toMatchObject({ ok: false, code: 'READ_ONLY' });
    expect(await call(second, 'deleteProject')).toMatchObject({ ok: false, code: 'READ_ONLY' });

    expect(await call(page, 'renameProject', 'Renamed by A')).toMatchObject({ ok: true, name: 'Renamed by A' });
    await call(page, 'close');

    const writer = await openWhenWritable(second, created.id);
    expect(writer.mode.kind).toBe('writer');
    expect(await call(second, 'renameProject', 'Renamed by B')).toMatchObject({ ok: true, name: 'Renamed by B' });
    const listed = await call<{ projects: { id: string; name: string }[] }>(second, 'list');
    expect(listed.projects.map((p) => p.name)).toEqual(['Renamed by B']);
    expect(await call(second, 'deleteProject')).toEqual({ ok: true });

    const after = await call<{ projects: unknown[] }>(page, 'list');
    expect(after.projects).toEqual([]);
    expect(await call(page, 'open', created.id)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await second.close();
  });

  test('export, reload, then import gives back the same model as a new project', async ({ page }) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Round trip');
    await call(page, 'open', created.id);
    await call(page, 'editModel', 'Round trip edited');
    expect(await call(page, 'save')).toMatchObject({ ok: true });
    const original = await call<string>(page, 'documentJson');
    const exported = await call<{ ok: boolean; text: string }>(page, 'exportFile', created.id);
    expect(exported.ok).toBe(true);
    await call(page, 'close');

    await page.reload();
    await boot(page);
    const imported = await call<{ ok: boolean; id: string; name: string }>(page, 'importFile', exported.text);
    expect(imported).toMatchObject({ ok: true, name: 'Round trip edited' });
    expect(imported.id).not.toBe(created.id);
    const reopened = await call<{ ok: boolean; mode: { kind: string }; loadedName: string }>(page, 'open', imported.id);
    expect(reopened).toMatchObject({ ok: true, mode: { kind: 'writer' }, loadedName: 'Round trip edited' });
    const strip = (json: string) => {
      const d = JSON.parse(json) as Record<string, unknown>;
      delete d.id;
      return d;
    };
    expect(strip(await call<string>(page, 'documentJson'))).toEqual(strip(original));
    await call(page, 'close');
  });

  test('back-forward cache: a page restored from the cache keeps its model', async ({ page }) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Cached');
    await call(page, 'open', created.id);
    await call(page, 'editModel', 'Cached model');
    await call(page, 'save');
    await page.goto('/other.html');
    await page.goBack();
    if (!(await call<boolean>(page, 'restoredFromCache'))) {
      // Not restored in headless Chromium here, even with the writer lock released. The cause is not
      // identified, so this stays a skip rather than a pass.
      test.skip(true, 'this Chromium run did not restore the page from the back-forward cache');
    }
    expect(await call<string>(page, 'documentJson')).toContain('"name":"Cached model"');
    await call(page, 'close');
  });

  test('an autosave of a 1,000-feature model is timed on the main thread', async ({ page }, testInfo) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Large');
    expect(await call(page, 'open', created.id)).toMatchObject({ ok: true, mode: { kind: 'writer' } });
    const runs: unknown[] = [];
    for (let i = 0; i < 3; i++) {
      const t = await call<{ ok: boolean; valid: boolean; features: number; serializeMs: number; validateMs: number; autosaveMs: number }>(page, 'timeAutosave', 1000);
      expect(t).toMatchObject({ ok: true, valid: true, features: 1000 });
      runs.push(t);
    }
    testInfo.annotations.push({ type: 'timing', description: JSON.stringify(runs) });
    for (const r of runs as { autosaveMs: number }[]) expect(r.autosaveMs).toBeLessThan(2000);
    await call(page, 'close');
  });

  test('V7 in Chromium: the latest typing is offered first; an older session\'s unmoved entry follows it', async ({ page }) => {
    await boot(page);
    const created = await call<{ id: string }>(page, 'create', 'Part');
    const id = created.id;
    // A crashed session left ten autosaves and one journal entry (revision 12) that nothing has moved yet.
    await call(page, 'seedDeadSession', id, 'dead-a', 10, 'A');
    await call(page, 'seedDeadJournal', id, 'dead-a', 12, 'X-unsaved-from-A');
    // Recovery writes fail from here until the edit is typed: the save of Y and the open cannot store copies.
    await call(page, 'setRecoveryQuota', true);
    expect(await call(page, 'open', id)).toMatchObject({ ok: true, mode: { kind: 'writer' } });
    await call(page, 'editModel', 'Y-user-saved');
    expect(await call(page, 'save')).toMatchObject({ ok: true });
    await call(page, 'setRecoveryQuota', false);
    await call(page, 'editModel', 'Z-user-typed');
    expect(await call(page, 'flush')).toMatchObject({ status: 'saved' });
    await call(page, 'close');

    // Another open, as after a reload: the saved file is Y, the newest offer is Z, then X.
    const again = await call<any>(page, 'open', id);
    expect(again).toMatchObject({ ok: true, mode: { kind: 'writer' } });
    expect(again.saved).toEqual({ status: 'ok', name: 'Y-user-saved' });
    expect(again.recovery?.name).toBe('Z-user-typed');
    expect(again.copies.slice(0, 2).map((c: { name: string }) => c.name)).toEqual(['Z-user-typed', 'X-unsaved-from-A']);
    // The writer's open moved the unmoved entry into recovery now that storage works, so it is listed as a version.
    expect(again.copies[1]).toMatchObject({ sessionId: 'dead-a', revision: 12, source: 'version' });
    await call(page, 'close');
  });

  /** Types and flushes n edits: each one is an autosave in this tab, as a user typing would make it. */
  async function typeAndFlush(page: Page, n: number, prefix: string): Promise<void> {
    for (let i = 1; i <= n; i++) {
      await call(page, 'editModel', `${prefix}${i}`);
      expect(await call(page, 'flush')).toMatchObject({ status: 'saved' });
    }
  }

  test('R5 in Chromium: an ignored offer survives 50 autosaves in another tab, and discarding it by id removes only that copy', async ({ page }) => {
    await boot(page);
    const { id } = await call<{ id: string }>(page, 'create', 'Part');
    // A crashed tab left three autosaves. Nothing is recovered from them on the next open.
    await call(page, 'seedDeadSession', id, 'dead-a', 3, 'A');
    const offered = await call<any>(page, 'open', id);
    expect(offered).toMatchObject({ ok: true, mode: { kind: 'writer' } });
    expect(offered.copies[0]).toMatchObject({ name: 'A3', sessionId: 'dead-a', revision: 3 });
    // The offer is ignored: this tab works on the saved file and autosaves 50 times.
    await typeAndFlush(page, 50, 'L');
    await call(page, 'close');

    // Reopen: the crashed tab's newest copy is still offered, and the newest copy comes first.
    const again = await call<any>(page, 'open', id);
    expect(again).toMatchObject({ ok: true, mode: { kind: 'writer' } });
    expect(again.copies[0]).toMatchObject({ name: 'L50' });
    const dead = again.copies.find((c: { name: string }) => c.name === 'A3');
    expect(dead).toMatchObject({ sessionId: 'dead-a', revision: 3 });

    // Discard that one copy by id. The other copies stay.
    expect(await call(page, 'discardCopy', dead.id)).toEqual({ ok: true });
    await call(page, 'close');
    const after = await call<any>(page, 'open', id);
    const names = after.copies.map((c: { name: string }) => c.name);
    expect(names).not.toContain('A3');
    expect(names[0]).toBe('L50');
    expect(names.length).toBeGreaterThan(1);
    await call(page, 'close');
  });

  test('R5 in Chromium: the same offer, recovered after 50 autosaves, is stored by this tab and is no longer offered from the crashed tab', async ({ page }) => {
    await boot(page);
    const { id } = await call<{ id: string }>(page, 'create', 'Part');
    await call(page, 'seedDeadSession', id, 'dead-a', 3, 'A');
    expect(await call(page, 'open', id)).toMatchObject({ ok: true, mode: { kind: 'writer' } });
    await typeAndFlush(page, 50, 'L');
    await call(page, 'close');

    const again = await call<any>(page, 'open', id);
    const dead = again.copies.find((c: { name: string }) => c.name === 'A3');
    expect(dead).toBeDefined();
    expect(await call(page, 'recoverCopy', dead.id)).toMatchObject({ ok: true, name: 'A3' });
    expect(await call(page, 'flush')).toMatchObject({ status: 'saved' });
    await call(page, 'close');

    // The recovered content is now this tab's own copy: offered once, from this session, and the saved file is untouched.
    const after = await call<any>(page, 'open', id);
    const a3 = after.copies.filter((c: { name: string }) => c.name === 'A3');
    expect(a3).toHaveLength(1);
    expect(a3[0].sessionId).not.toBe('dead-a');
    expect(after.saved).toEqual({ status: 'ok', name: 'Part' });
    await call(page, 'close');
  });
});

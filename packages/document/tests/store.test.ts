import { modelMeaning } from '../src/testing/same-model';
import { describe, expect, it } from 'vitest';
import { DocumentStore, type StoreEvent } from '../src/store/document-store';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import { renameFeature, setSuppressed, deleteFeature, setParameterExpr } from '../src/edit/commands';
import { EditError } from '../src/core/diagnostics';

function newStore(document = sampleDocument()) {
  const kernel = new FakeKernel();
  const store = new DocumentStore({ kernel, solver: new FakeSolver(), document });
  return { kernel, store };
}

describe('document store: revisions and results', () => {
  it('a transaction returns the regeneration and advances the revision', async () => {
    const { store } = newStore();
    expect(store.revision).toBe(0);
    const run = await store.transact('rename', 'user', (d) => {
      d.name = 'Renamed';
    });
    expect(run!.current.status).toBe('ok');
    expect(store.revision).toBe(1);
    expect(store.result!.current.generation).toBe(1);
    expect(store.document.name).toBe('Renamed');
  });

  it('a recipe that changes nothing returns null and does not advance the revision', async () => {
    const { store } = newStore();
    expect(await store.transact('noop', 'user', () => undefined)).toBeNull();
    expect(store.revision).toBe(0);
  });

  it('the revision is monotonic across edit, undo, redo and load', async () => {
    const { store } = newStore();
    const seen: number[] = [store.revision];
    await store.apply('rename', 'user', (d) => renameFeature(d, 'f5', 'Body B'));
    seen.push(store.revision);
    await store.undo();
    seen.push(store.revision);
    await store.redo();
    seen.push(store.revision);
    await store.load(store.serialize('now'));
    seen.push(store.revision);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1]!);
  });

  it('a command error leaves the document and the revision untouched', async () => {
    const { store } = newStore();
    const before = store.document;
    await expect(store.apply('bad', 'user', (d) => renameFeature(d, 'f5', '   '))).rejects.toMatchObject({ code: 'BAD_NAME' });
    expect(store.document).toBe(before);
    expect(store.revision).toBe(0);
  });

  it('a superseded regeneration resolves to the latest result, and the first run costs no kernel work', async () => {
    const { kernel, store } = newStore();
    const p1 = store.transact('first', 'user', (d) => {
      d.name = 'one';
    });
    const p2 = store.transact('second', 'user', (d) => {
      d.name = 'two';
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r2!.current.status).toBe('ok');
    expect(r1!.current.generation).toBe(r2!.current.generation);
    expect(store.result!.current.generation).toBe(2);
    // The first run was superseded before its first kernel call, so only the second run touched the kernel.
    expect(kernel.calls.length).toBe(4);
  });
});

describe('document store: preview, commit and discard', () => {
  it('a preview changes nothing committed, and its dry run leaves the viewport on the old result', async () => {
    const { kernel, store } = newStore();
    await store.apply('seed', 'user', (d) => renameFeature(d, 'f5', 'Body B'));
    const committed = store.result!;
    const revisionBefore = store.revision;
    const p = await store.preview('AI: thicker', 'ai', (d) => setParameterExpr(d, 'pD', '20 mm'));
    expect(p).not.toBeNull();
    expect(p!.run.current.dryRun).toBe(true);
    expect(p!.run.viewport!.generation).toBe(committed.current.generation);
    expect(store.document).not.toBe(p!.document);
    expect(store.revision).toBe(revisionBefore);
    expect(store.pendingPreview?.id).toBe(p!.id);
    expect(kernel.calls.length).toBeGreaterThan(0);
  });

  it('commit applies the preview as one undo step', async () => {
    const { store } = newStore();
    const p = await store.preview('AI: rename', 'ai', (d) => renameFeature(d, 'f2', 'Main body'));
    await store.commit(p!.id);
    expect(store.document.features.find((f) => f.id === 'f2')!.name).toBe('Main body');
    expect(store.pendingPreview).toBeNull();
    expect(store.canUndo).toBe(true);
    await store.undo();
    expect(store.document.features.find((f) => f.id === 'f2')!.name).toBe('Extrude 1');
  });

  it('a preview is dropped by any other change, so committing it reports that it is gone', async () => {
    const { store } = newStore();
    const p = await store.preview('AI', 'ai', (d) => renameFeature(d, 'f2', 'x'));
    await store.transact('user edit', 'user', (d) => {
      d.name = 'changed';
    });
    expect(store.pendingPreview).toBeNull();
    await expect(store.commit(p!.id)).rejects.toMatchObject({ code: 'NO_SUCH_PREVIEW' });
  });

  it('discard removes the preview without touching the document', async () => {
    const { store } = newStore();
    const before = store.document;
    const p = await store.preview('AI', 'ai', (d) => renameFeature(d, 'f2', 'x'));
    store.discard(p!.id);
    expect(store.document).toBe(before);
    expect(store.pendingPreview).toBeNull();
    expect(store.canUndo).toBe(false);
  });

  it('a preview that changes nothing is reported as null', async () => {
    const { store } = newStore();
    expect(await store.preview('noop', 'user', (d) => d)).toBeNull();
  });
});

describe('document store: undo, redo, load and events', () => {
  it('undo and redo restore the document exactly and keep the undo labels', async () => {
    // Loaded first, as the app does: a load stores the solved positions, so the document is the one the solve gives.
    const { store } = newStore();
    await store.load(store.serialize('2026-12-14T00:00:00.000Z'));
    const original = store.document;
    await store.apply('suppress f3', 'user', (d) => setSuppressed(d, 'f3', true));
    const edited = store.document;
    await store.undo();
    expect(store.document).toEqual(original);
    await store.redo();
    expect(store.document).toEqual(edited);
    expect(store.undoLabels()).toEqual(['user: suppress f3']);
  });

  it('serialize and load round-trip the document, and loading clears the undo history', async () => {
    const { store } = newStore();
    await store.apply('delete body', 'user', (d) => deleteFeature(d, 'f6').document);
    const text = store.serialize('2026-12-14T00:00:00.000Z');
    const { store: other } = newStore();
    await other.load(text);
    expect(modelMeaning(other.document)).toEqual(modelMeaning(store.document));
    expect(other.canUndo).toBe(false);
  });

  it('subscribers receive document, result and preview events, and can unsubscribe', async () => {
    const { store } = newStore();
    const events: StoreEvent['type'][] = [];
    const off = store.subscribe((e) => events.push(e.type));
    await store.transact('edit', 'user', (d) => {
      d.name = 'x';
    });
    expect(events).toEqual(['document', 'result']);
    off();
    await store.transact('edit 2', 'user', (d) => {
      d.name = 'y';
    });
    expect(events).toEqual(['document', 'result']);
  });

  it('a disposed store refuses further work', async () => {
    const { store } = newStore();
    await store.dispose();
    await expect(store.transact('late', 'user', () => undefined)).rejects.toBeInstanceOf(EditError);
  });
});

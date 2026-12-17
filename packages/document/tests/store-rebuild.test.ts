import { describe, expect, it } from 'vitest';
import { DocumentStore, type StoreEvent } from '../src/store/document-store';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';

function newStore() {
  const kernel = new FakeKernel();
  const store = new DocumentStore({ kernel, solver: new FakeSolver(), document: sampleDocument() });
  return { kernel, store };
}

describe('document store: rebuild and cancelRun', () => {
  it('rebuild regenerates the same document with no undo step and no revision change', async () => {
    const { store } = newStore();
    // Loaded first, as the app does: the load stores the solved positions, so a rebuild has nothing to store.
    await store.load(store.serialize('2026-12-14T00:00:00.000Z'));
    const before = store.document;
    const revision = store.revision;
    const undoSteps = store.undoLabels().length;
    const run = await store.rebuild();
    expect(run.current.status).toBe('ok');
    expect(store.document).toBe(before);
    expect(store.revision).toBe(revision);
    expect(store.undoLabels().length).toBe(undoSteps);
    expect(store.result).not.toBeNull();
  });

  it('cancelRun supersedes the regeneration in progress: nothing is shown and the last result stays', async () => {
    const { store } = newStore();
    await store.rebuild();
    const shown = store.result;
    const events: StoreEvent[] = [];
    store.subscribe((e) => events.push(e));
    const pending = store.transact('Rename', 'user', (d) => {
      d.name = 'Changed';
    });
    store.cancelRun();
    const run = await pending;
    expect(run!.current.status).toBe('superseded');
    expect(events.some((e) => e.type === 'result')).toBe(false);
    expect(store.result).toBe(shown);
    // The edit itself is kept; the next rebuild shows it.
    expect(store.document.name).toBe('Changed');
    const rebuilt = await store.rebuild();
    expect(rebuilt.current.status).toBe('ok');
  });

  it('a rebuild discards a pending preview', async () => {
    const { store } = newStore();
    await store.rebuild();
    const preview = await store.preview('Rename', 'user', (d) => ({ ...d, name: 'Preview' }));
    expect(preview).not.toBeNull();
    expect(store.pendingPreview).not.toBeNull();
    await store.rebuild();
    expect(store.pendingPreview).toBeNull();
  });
});

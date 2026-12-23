// Save, load and undo, on a real DocumentStore (with the document package's test kernel).
import { modelMeaning } from '@cad/document/testing';
import { parseProject } from '@cad/document';
import { DocumentStore, type ModelDocument } from '@cad/document';
import { FakeKernel, FakeSolver, sampleDocument } from '@cad/document/testing';
import { describe, expect, it } from 'vitest';
import type { DocumentSource } from '../src/autosave';
import { ProjectSession } from '../src/session';
import { createMemoryRepository, FakeClock, MemoryWriterLocks } from '../src/testing';

// Compile-time check: a DocumentStore can be attached as a DocumentSource without adapters.
const asSource: DocumentSource = null as unknown as DocumentStore;
void asSource;

function newStore(document: ModelDocument): DocumentStore {
  return new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document });
}

describe('save, load and undo round-trip exactly', () => {
  it('a saved model loads back identical, and undo after a later edit returns to the saved state', async () => {
    const h = createMemoryRepository();
    const created = await h.repository.create('Sample');
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;

    const store = newStore(sampleDocument());
    const session = await ProjectSession.open({ repository: h.repository, projectId: id, locks: new MemoryWriterLocks(), clock: new FakeClock() });
    if (!session.ok) throw new Error('open failed');
    const attached = await session.value.attach(store, { debounceMs: 60_000, maxDelayMs: 60_000 });
    if (!attached.ok) throw new Error('attach failed');

    await store.transact('Edit name', 'user', (d) => {
      d.name = 'Saved state';
    });
    const saved = await session.value.save();
    expect(saved.ok).toBe(true);
    const savedDocument = JSON.parse(JSON.stringify(store.document));
    const storedText = (await h.projects.loadProject(id))!.text;

    // Load: a fresh store from the stored text is the same model.
    const loaded = newStore(sampleDocument());
    await loaded.load(storedText);
    expect(modelMeaning(loaded.document)).toEqual(modelMeaning(savedDocument));
    expect(loaded.canUndo).toBe(false);

    // Undo: an edit after the save, then undo, lands on exactly the saved model.
    await store.transact('Later edit', 'user', (d) => {
      d.name = 'Later edit';
    });
    expect(store.document.name).toBe('Later edit');
    await store.undo();
    expect(JSON.parse(JSON.stringify(store.document))).toEqual(savedDocument);
    expect(modelMeaning(parseProject(store.serialize('2026-04-04T00:00:00.000Z')).document)).toEqual(modelMeaning(savedDocument));

    await session.value.close();
    await store.dispose();
    await loaded.dispose();
  });
});

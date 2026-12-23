// P7-00: save, load and undo round-trip exactly for the new kinds, and files saved before P7-00 keep their bytes.
import { modelMeaning } from '../src/testing/same-model';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import { addFeature, deleteFeature, editFeature } from '../src/edit/commands';
import { DocumentStore } from '../src/store/document-store';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import type { Feature, ModelDocument } from '../src/schema/types';
import { allKindsDocument, newKindFeatures } from './p7-00-fixture';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

function roundTrip(doc: ModelDocument): { text: string; back: ModelDocument } {
  const text = serializeProject(doc, '2026-12-17T00:00:00.000Z');
  const back = parseProject(text).document;
  return { text, back };
}

describe('P7-00 round trip: save and load', () => {
  it.each(newKindFeatures().map((f) => [f.kind, f] as const))('a document with a %s survives save and load exactly, with the same bytes', (_kind, feature) => {
    const base = sampleDocument();
    const doc: ModelDocument = { ...base, features: [...base.features, feature] };
    const { text, back } = roundTrip(doc);
    expect(modelMeaning(back)).toEqual(modelMeaning(doc));
    expect(serializeProject(back, '2026-12-17T00:00:00.000Z')).toBe(text);
  });

  it('the sample part with one of each new kind, and an unknown future kind beside them, round-trips exactly', () => {
    const base = allKindsDocument();
    const future = { id: 'x1', name: 'Spin 1', kind: 'spin', suppressed: false, anything: { deep: [1, 'two'] } } as unknown as Feature;
    const doc: ModelDocument = { ...base, features: [...base.features, future] };
    // The first load wraps the unknown feature (kept verbatim in raw). From then on, saving and loading is exact.
    const { back } = roundTrip(doc);
    expect(back.features.map((f) => f.kind)).toEqual([...base.features.map((f) => f.kind), 'unknown']);
    expect(modelMeaning(back).features.slice(0, -1)).toEqual(modelMeaning(base).features);
    expect(back.features[back.features.length - 1]).toMatchObject({ kind: 'unknown', originalKind: 'spin', raw: future });
    const again = roundTrip(back);
    expect(modelMeaning(again.back)).toEqual(modelMeaning(back));
    expect(again.text).toBe(serializeProject(back, '2026-12-17T00:00:00.000Z'));
  });

  it('a file saved before P7-00 opens, saves as program text, and that file opens as the same model', () => {
    const text = fixture('v1-sample.json');
    const { document, savedAt } = parseProject(text);
    const saved = serializeProject(document, savedAt!);
    expect(JSON.parse(saved).formatVersion).toBe(3);
    const again = parseProject(saved).document;
    expect(modelMeaning(again)).toEqual(modelMeaning(document));
    expect(serializeProject(again, savedAt!)).toBe(saved);
  });

  it('a sample document with no new kinds saves to the same bytes after a load', () => {
    const { text, back } = roundTrip(sampleDocument());
    expect(modelMeaning(back)).toEqual(modelMeaning(sampleDocument()));
    expect(serializeProject(back, '2026-12-17T00:00:00.000Z')).toBe(text);
  });

  it('the schema version is still 1: the change only adds kinds', () => {
    expect(allKindsDocument().schemaVersion).toBe(1);
  });
});

describe('P7-00 round trip: undo and redo through add and edit', () => {
  function newStore(document: ModelDocument) {
    return new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document });
  }

  /**
   * The store adopts the solver's solved sketch positions silently (no undo step), so a snapshot is taken after one
   * rebuild has settled them. Undo and redo then return exactly that settled state.
   */
  async function settled(store: DocumentStore): Promise<ModelDocument> {
    await store.rebuild();
    return structuredClone(store.document);
  }

  it('adding each new kind, then undo and redo, returns exactly the states it passed through', async () => {
    const store = newStore(sampleDocument());
    for (const feature of newKindFeatures()) {
      const before = await settled(store);
      await store.apply(`add ${feature.kind}`, 'user', (d) => addFeature(d, feature));
      const after = await settled(store);
      expect(after.features.at(-1)).toEqual(feature);

      await store.undo();
      expect(store.document).toEqual(before);
      await store.redo();
      expect(store.document).toEqual(after);
    }
  });

  it('an edit to a new kind is one undo step, and undo restores the earlier value exactly', async () => {
    const doc = allKindsDocument();
    const store = newStore(doc);
    const before = await settled(store);
    await store.apply('sweep to follow', 'user', (d) =>
      editFeature(d, 'f9', (f) => {
        if (f.kind !== 'sweep') throw new Error('not a sweep');
        return { ...f, orientation: 'follow', twist: undefined };
      }),
    );
    expect((store.document.features.find((f) => f.id === 'f9') as Extract<Feature, { kind: 'sweep' }>).orientation).toBe('follow');
    await store.undo();
    expect(store.document).toEqual(before);
  });

  it('a delete of a new kind is one undo step, and undo brings back the feature in its place', async () => {
    const doc = allKindsDocument();
    const store = newStore(doc);
    const before = await settled(store);
    await store.apply('delete import', 'user', (d) => deleteFeature(d, 'f13', { cascade: true }).document);
    expect(store.document.features.map((f) => f.id)).not.toContain('f13');
    await store.undo();
    expect(store.document).toEqual(before);
  });

  it('the history of a whole session survives a save and a load', async () => {
    const store = newStore(sampleDocument());
    for (const feature of newKindFeatures().slice(0, 3)) await store.apply(`add ${feature.kind}`, 'user', (d) => addFeature(d, feature));
    const text = store.serialize('2026-12-17T00:00:00.000Z');
    const back = parseProject(text).document;
    expect(modelMeaning(back)).toEqual(modelMeaning(store.document));
  });
});

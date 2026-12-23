// P8-00: save, load and undo round-trip exactly for the new kinds and sketch parts, and the files saved before P8-00 still open.
import { modelMeaning } from '../src/testing/same-model';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentChecksum, parseProject, serializeProject } from '../src/persistence/envelope';
import { addFeature } from '../src/edit/commands';
import { DocumentStore } from '../src/store/document-store';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import type { Feature, ModelDocument } from '../src/schema/types';
import { p8Document, p8Example, p8StepFeatures, p8Sketch } from './p8-00-fixture';

const STAMP = '2026-12-18T00:00:00.000Z';
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

function roundTrip(doc: ModelDocument): { text: string; back: ModelDocument } {
  const text = serializeProject(doc, STAMP);
  return { text, back: parseProject(text).document };
}

describe('P8-00 round trip: each new kind and sketch part, saved and loaded', () => {
  it.each(p8StepFeatures().map((f) => [f.kind, f] as const))('a document with a %s survives save and load exactly, with the same bytes', (_kind, feature) => {
    const base = sampleDocument();
    const doc: ModelDocument = { ...base, features: [...base.features, feature] };
    const { text, back } = roundTrip(doc);
    expect(modelMeaning(back)).toEqual(modelMeaning(doc));
    expect(serializeProject(back, STAMP)).toBe(text);
  });

  it('a sketch with the P8-00 entities and a DXF import source survives save and load exactly', () => {
    const { text, back } = roundTrip(p8Document());
    const sketch = back.features.find((f) => f.id === 'p8s') as unknown as Record<string, unknown>;
    const meaning = modelMeaning(p8Document());
    expect(modelMeaning(back).features.find((f) => f.id === 'p8s')).toEqual(meaning.features.find((f) => f.id === 'p8s'));
    expect(sketch.importedFrom).toEqual(p8Sketch().importedFrom);
    expect(modelMeaning(back)).toEqual(meaning);
    expect(serializeProject(back, STAMP)).toBe(text);
  });

  it('a slider step on a parameter survives save and load exactly', () => {
    const base = sampleDocument();
    const doc: ModelDocument = { ...base, parameters: [...base.parameters, { id: 'ps', name: 'slider', kind: 'length', expr: '5 mm', min: 0, max: 10, step: 0.5, scope: { kind: 'global' } }] };
    const { text, back } = roundTrip(doc);
    expect(back.parameters.at(-1)).toMatchObject({ step: 0.5 });
    expect(serializeProject(back, STAMP)).toBe(text);
  });

  it('the whole P8-00 document, with an unknown future kind beside it, saves and loads to the same bytes after the first load', () => {
    const future = { id: 'x9', name: 'Spin 9', kind: 'spin', suppressed: false, anything: { deep: [1, 'two'] } } as unknown as Feature;
    const doc: ModelDocument = { ...p8Document(), features: [...p8Document().features, future] };
    const { back } = roundTrip(doc);
    expect(back.features.at(-1)).toMatchObject({ kind: 'unknown', originalKind: 'spin', raw: future });
    const again = roundTrip(back);
    expect(modelMeaning(again.back)).toEqual(modelMeaning(back));
    expect(again.text).toBe(serializeProject(back, STAMP));
  });

  it('the schema version is still 1: the change only adds kinds and fields (ADR-015)', () => {
    expect(p8Document().schemaVersion).toBe(1);
    expect(roundTrip(p8Document()).back.schemaVersion).toBe(1);
  });
});

describe('P8-00 files saved before P8-00 still open', () => {
  /**
   * The fixture's features and the opened document's. The unknown-kinds envelope carries a placeholder checksum, so it gets
   * the real one first, as the history test does. A bare v0 file has no envelope.
   */
  function opened(name: string): { before: { id: string }[]; document: ModelDocument } {
    const raw = JSON.parse(fixture(name));
    const before: { id: string }[] = (raw.document ?? raw).features;
    if (raw.document && name === 'v1-unknown-kinds.json') raw.checksum = documentChecksum(raw.document as ModelDocument);
    return { before, document: parseProject(JSON.stringify(raw)).document };
  }

  it.each(['v0-legacy-bare.json', 'v1-sample.json', 'v1-unknown-kinds.json'])('%s opens with the same features, and adds no P8-00 fields', (name) => {
    const { before, document } = opened(name);
    expect(document.schemaVersion).toBe(1);
    expect(document.features.map((f) => f.id)).toEqual(before.map((f) => f.id));
    for (const f of document.features) {
      expect(f).not.toHaveProperty('extraEntities');
      expect(f).not.toHaveProperty('importedFrom');
    }
  });

  it('a pre-P8 sample saves as program text and opens again as the same model', () => {
    const text = fixture('v1-sample.json');
    const { document, savedAt } = parseProject(text);
    expect(modelMeaning(parseProject(serializeProject(document, savedAt!)).document)).toEqual(modelMeaning(document));
  });
});

describe('P8-00 round trip: undo and redo through add and edit', () => {
  function newStore(document: ModelDocument) {
    return new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document });
  }

  /** The store adopts the solver's solved sketch positions silently, so a snapshot is taken after one rebuild has settled them. */
  async function settled(store: DocumentStore): Promise<ModelDocument> {
    await store.rebuild();
    return structuredClone(store.document);
  }

  it('adding each P8-00 step kind, then undo and redo, returns exactly the states it passed through', async () => {
    const store = newStore(sampleDocument());
    for (const feature of p8StepFeatures()) {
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

  it('an edit to a P8-00 feature is one undo step, and undo restores the earlier value exactly', async () => {
    const store = newStore(p8Document());
    const before = await settled(store);
    await store.apply('scale to 2', 'user', (d) => ({ ...d, features: d.features.map((f) => (f.id === 'p3' ? { ...p8Example('p3'), factor: { expr: '2' } } : f)) }));
    expect((store.document.features.find((f) => f.id === 'p3') as { factor: { expr: string } }).factor).toEqual({ expr: '2' });
    await store.undo();
    expect(store.document).toEqual(before);
  });
});

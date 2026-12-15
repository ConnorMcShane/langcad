import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DocumentHistory } from '../src/history.ts';
import { sampleDocument } from '../src/fixtures.ts';
import { Regenerator } from '../src/regen.ts';
import { FakeKernel } from '../src/kernel.ts';
import { MemoryProjectStore, parseProject, ProjectFileError, serializeProject, PROJECT_FORMAT } from '../src/persistence.ts';
import type { ModelDocument } from '../src/schema.ts';

type Doc = ModelDocument;

test('transact then undo then redo restores the document exactly', () => {
  const h = new DocumentHistory<Doc>(sampleDocument());
  const before = h.doc;
  h.transact('rename body', 'user', (d) => {
    d.name = 'renamed';
  });
  assert.equal(h.doc.name, 'renamed');
  h.undo();
  assert.deepEqual(h.doc, before);
  h.redo();
  assert.equal(h.doc.name, 'renamed');
});

test('an AI batch of several edits is one undo step', () => {
  const h = new DocumentHistory<Doc>(sampleDocument());
  const before = h.doc;
  h.transact('AI: retune body B', 'ai', (d) => {
    const set = (name: string, expr: string) => {
      const p = d.parameters.find((x) => x.name === name)!;
      p.expr = expr;
    };
    set('depth2', '14 mm');
    set('chamfer', '2 mm');
    set('width', '50 mm');
  });
  assert.equal(h.history().length, 1);
  h.undo();
  assert.deepEqual(h.doc, before, 'one undo reverts all three edits');
});

test('preview computes a result without changing the document or the undo stack', () => {
  const h = new DocumentHistory<Doc>(sampleDocument());
  const before = h.doc;
  const pv = h.preview('AI proposal', 'ai', (d) => {
    d.parameters.find((p) => p.name === 'depth')!.expr = '20 mm';
  });
  assert.ok(pv);
  assert.equal(h.doc, before, 'current document is unchanged');
  assert.equal(h.canUndo, false);
  assert.equal(pv.next.parameters.find((p) => p.name === 'depth')!.expr, '20 mm');
  h.commit(pv);
  assert.equal(h.canUndo, true);
  h.undo();
  assert.deepEqual(h.doc, before);
});

test('a recipe that changes nothing is not recorded', () => {
  const h = new DocumentHistory<Doc>(sampleDocument());
  assert.equal(h.transact('no-op', 'user', () => undefined), null);
  assert.equal(h.canUndo, false);
});

test('undo of an edit returns to cached results, so the regenerator does no kernel work', async () => {
  const kernel = new FakeKernel();
  const regen = new Regenerator(kernel);
  const h = new DocumentHistory<Doc>(sampleDocument());
  await regen.regenerate(h.doc, { generation: 1 });
  h.transact('depth2 = 14', 'user', (d) => {
    d.parameters.find((p) => p.name === 'depth2')!.expr = '14 mm';
  });
  await regen.regenerate(h.doc, { generation: 2 });
  const callsBeforeUndo = kernel.calls.length;
  h.undo();
  const back = await regen.regenerate(h.doc, { generation: 3 });
  assert.equal(back.current.status, 'ok');
  assert.equal(kernel.calls.length, callsBeforeUndo, 'no kernel calls for the undo');
});

test('project file round trip returns an equal document', () => {
  const doc = sampleDocument();
  const text = serializeProject(doc, '2026-12-14T00:00:00.000Z');
  assert.equal(JSON.parse(text).format, PROJECT_FORMAT);
  const back = parseProject(text);
  assert.deepEqual(back.document, doc);
  assert.equal(back.savedAt, '2026-12-14T00:00:00.000Z');
});

test('a damaged project file is rejected by checksum', () => {
  const text = serializeProject(sampleDocument(), 'now');
  const damaged = text.replace('"20 mm"', '"21 mm"');
  assert.notEqual(damaged, text);
  assert.throws(() => parseProject(damaged), (e: unknown) => e instanceof ProjectFileError && e.code === 'CHECKSUM');
});

test('a file from a newer schema is refused, not silently downgraded', () => {
  const doc = { ...sampleDocument(), schemaVersion: 99 };
  assert.throws(() => parseProject(JSON.stringify(doc)), (e: unknown) => e instanceof ProjectFileError && e.code === 'FORMAT');
});

test('a schema 1 file is migrated: numeric fillet radius becomes an expression with a unit', () => {
  const legacy = {
    schemaVersion: 1,
    id: 'old',
    name: 'Old',
    displayLengthUnit: 'mm',
    parameters: [],
    features: [
      { id: 'f3', name: 'Fillet', kind: 'fillet', suppressed: false, target: 'f2', edges: [], radius: 2 },
    ],
    rollbackFeatureId: null,
    bodies: [],
    configurations: [],
    activeConfigurationId: 'default',
    components: [],
  };
  const doc = parseProject(JSON.stringify(legacy)).document;
  assert.equal(doc.schemaVersion, 2);
  const f = doc.features[0] as { radius: { expr: string } };
  assert.deepEqual(f.radius, { expr: '2 mm' });
});

test('a feature kind this build does not know is kept verbatim and marked unknown', () => {
  const doc = { ...sampleDocument(), features: [...sampleDocument().features, { id: 'x1', name: 'Loft', kind: 'loft', suppressed: false, sections: [1, 2] }] };
  const back = parseProject(JSON.stringify(doc)).document;
  const x = back.features.find((f) => f.id === 'x1')!;
  assert.equal(x.kind, 'unknown');
  assert.equal((x as { originalKind: string }).originalKind, 'loft');
  assert.deepEqual((x as { raw: { sections: number[] } }).raw.sections, [1, 2]);
});

test('autosave never replaces a newer recovery copy with an older one', async () => {
  const store = new MemoryProjectStore();
  await store.putAutosave({ projectId: 'p', revision: 5, savedAt: 'b', text: 'new' });
  await store.putAutosave({ projectId: 'p', revision: 4, savedAt: 'a', text: 'old' });
  assert.equal((await store.getAutosave('p'))!.text, 'new');
  await store.clearAutosave('p');
  assert.equal(await store.getAutosave('p'), undefined);
});

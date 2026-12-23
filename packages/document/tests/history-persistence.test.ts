import { modelMeaning } from '../src/testing/same-model';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DocumentHistory } from '../src/store/history';
import { sampleDocument } from '../src/testing/fixtures';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { Regenerator } from '../src/regen';
import { MemoryProjectStore } from '../src/persistence/project-store';
import { PROJECT_FORMAT, ProjectFileError, documentChecksum, parseProject, serializeProject } from '../src/persistence/envelope';
import { EditError } from '../src/core/diagnostics';
import type { ModelDocument } from '../src/schema/types';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('history: undo and redo', () => {
  it('transact then undo then redo restores the document exactly', () => {
    const h = new DocumentHistory<ModelDocument>(sampleDocument());
    const before = h.doc;
    h.transact('rename body', 'user', (d) => {
      d.name = 'renamed';
    });
    expect(h.doc.name).toBe('renamed');
    h.undo();
    expect(h.doc).toEqual(before);
    h.redo();
    expect(h.doc.name).toBe('renamed');
  });

  it('an AI batch of several edits is one undo step', () => {
    const h = new DocumentHistory<ModelDocument>(sampleDocument());
    const before = h.doc;
    h.transact('AI: retune body B', 'ai', (d) => {
      const set = (name: string, expr: string) => {
        d.parameters.find((x) => x.name === name)!.expr = expr;
      };
      set('depth2', '14 mm');
      set('chamfer', '2 mm');
      set('width', '50 mm');
    });
    expect(h.history()).toHaveLength(1);
    h.undo();
    expect(h.doc).toEqual(before);
  });

  it('preview computes a result without changing the document or the undo stack', () => {
    const h = new DocumentHistory<ModelDocument>(sampleDocument());
    const before = h.doc;
    const pv = h.preview('AI proposal', 'ai', (d) => {
      d.parameters.find((p) => p.name === 'depth')!.expr = '20 mm';
    });
    expect(pv).not.toBeNull();
    expect(h.doc).toBe(before);
    expect(h.canUndo).toBe(false);
    expect(pv!.next.parameters.find((p) => p.name === 'depth')!.expr).toBe('20 mm');
    h.commit(pv!);
    expect(h.canUndo).toBe(true);
    h.undo();
    expect(h.doc).toEqual(before);
  });

  it('a preview is refused once the document has changed under it', () => {
    const h = new DocumentHistory<ModelDocument>(sampleDocument());
    const pv = h.preview('stale', 'user', (d) => {
      d.name = 'a';
    })!;
    h.transact('other', 'user', (d) => {
      d.name = 'b';
    });
    expect(() => h.commit(pv)).toThrow(EditError);
    try {
      h.commit(pv);
    } catch (err) {
      expect((err as EditError).code).toBe('STALE_PREVIEW');
    }
  });

  it('a recipe that changes nothing is not recorded', () => {
    const h = new DocumentHistory<ModelDocument>(sampleDocument());
    expect(h.transact('no-op', 'user', () => undefined)).toBeNull();
    expect(h.canUndo).toBe(false);
  });

  it('undo of an edit returns to cached results, so the regenerator does no kernel work', async () => {
    const kernel = new FakeKernel();
    const regen = new Regenerator({ kernel, solver: new FakeSolver() });
    const h = new DocumentHistory<ModelDocument>(sampleDocument());
    await regen.regenerate(h.doc, { generation: 1 });
    h.transact('depth2 = 14', 'user', (d) => {
      d.parameters.find((p) => p.name === 'depth2')!.expr = '14 mm';
    });
    await regen.regenerate(h.doc, { generation: 2 });
    const callsBeforeUndo = kernel.calls.length;
    h.undo();
    const back = await regen.regenerate(h.doc, { generation: 3 });
    expect(back.current.status).toBe('ok');
    expect(kernel.calls.length).toBe(callsBeforeUndo);
  });
});

describe('persistence: envelope', () => {
  it('project file round trip returns an equal document', () => {
    const doc = sampleDocument();
    const text = serializeProject(doc, '2026-12-14T00:00:00.000Z');
    expect(JSON.parse(text).format).toBe(PROJECT_FORMAT);
    const back = parseProject(text);
    expect(modelMeaning(back.document)).toEqual(modelMeaning(doc));
    expect(back.savedAt).toBe('2026-12-14T00:00:00.000Z');
  });

  it('the golden v1 file parses to the sample document, and writing it again gives program text for the same model', () => {
    const text = fixture('v1-sample.json');
    const { document } = parseProject(text);
    expect(document).toEqual(sampleDocument());
    const saved = serializeProject(document, '2026-12-14T00:00:00.000Z');
    expect(JSON.parse(saved)).toMatchObject({ formatVersion: 3, source: expect.stringContaining('sketch') });
    expect(modelMeaning(parseProject(saved).document)).toEqual(modelMeaning(document));
  });

  it('a damaged project file is rejected by checksum', () => {
    const text = serializeProject(sampleDocument(), 'now');
    const damaged = text.replace('20 mm', '21 mm');
    expect(damaged).not.toBe(text);
    expect(() => parseProject(damaged)).toThrow(ProjectFileError);
    try {
      parseProject(damaged);
    } catch (err) {
      expect((err as ProjectFileError).code).toBe('CHECKSUM');
    }
  });

  it('a file from a newer schema is refused, not silently downgraded', () => {
    const doc = { ...sampleDocument(), schemaVersion: 99 };
    try {
      parseProject(JSON.stringify(doc));
      throw new Error('expected refusal');
    } catch (err) {
      expect(err).toBeInstanceOf(ProjectFileError);
      expect((err as ProjectFileError).code).toBe('FORMAT');
    }
  });

  it('a newer envelope version is refused', () => {
    const env = JSON.parse(serializeProject(sampleDocument(), 'now'));
    // Version 3 holds the program (ADR-019), so the first version this build refuses is 4.
    env.formatVersion = 4;
    expect(() => parseProject(JSON.stringify(env))).toThrow(/newer than this build/);
  });

  it('a program from a newer schema is refused', () => {
    const env = JSON.parse(serializeProject(sampleDocument(), 'now'));
    env.schemaVersion = 99;
    expect(() => parseProject(JSON.stringify(env))).toThrow(/newer than this build/);
  });

  it('a feature kind this build does not know is kept verbatim and marked unknown, and survives a save', () => {
    const doc = { ...sampleDocument(), features: [...sampleDocument().features, { id: 'x1', name: 'Spin', kind: 'spin', suppressed: false, sections: [1, 2] }] };
    const back = parseProject(JSON.stringify(doc)).document;
    const x = back.features.find((f) => f.id === 'x1')!;
    expect(x.kind).toBe('unknown');
    expect(x).toMatchObject({ originalKind: 'spin', raw: { sections: [1, 2] } });
    const again = parseProject(serializeProject(back, 'now')).document;
    expect(again.features.find((f) => f.id === 'x1')).toEqual(x);
  });

  it('a v1 envelope written by a newer build keeps its unknown features through a load', () => {
    const env = JSON.parse(fixture('v1-unknown-kinds.json'));
    env.checksum = documentChecksum(env.document);
    const { document } = parseProject(JSON.stringify(env));
    expect(document.features[0]).toMatchObject({ kind: 'unknown', originalKind: 'spin', raw: { sections: [1, 2] } });
  });
});

describe('persistence: migration', () => {
  it('a bare v0 file is migrated: numeric dimensions become expressions with units, and profiles lose their region key', () => {
    const doc = parseProject(fixture('v0-legacy-bare.json')).document;
    expect(doc.schemaVersion).toBe(1);
    expect(doc.format).toBe('sketch-studio.document');
    const extrude = doc.features.find((f) => f.id === 'f2') as unknown as { extent: unknown; direction: unknown; profiles: unknown[] };
    expect(extrude.extent).toEqual({ kind: 'blind', distance: { expr: '10 mm' } });
    expect(extrude.direction).toEqual({ kind: 'symmetric' });
    expect(extrude.profiles).toEqual([{ sketchId: 's1', outer: [], holes: [] }]);
    const fillet = doc.features.find((f) => f.id === 'f3') as unknown as { radius: unknown };
    expect(fillet.radius).toEqual({ expr: '2 mm' });
    const revolve = doc.features.find((f) => f.id === 'f4') as unknown as { angle: unknown };
    expect(revolve.angle).toEqual({ expr: '90 deg' });
    const sketch = doc.features.find((f) => f.id === 's1') as unknown as { constraints: { constraint: { value?: unknown } }[] };
    expect(sketch.constraints[0]!.constraint.value).toEqual({ expr: '40 mm' });
    expect(sketch.constraints[1]!.constraint.value).toEqual({ expr: '90 deg' });
    expect(doc.configurations).toEqual([]);
    expect(doc.activeConfigurationId).toBe('default');
  });

  it('migration output is stable: migrating twice gives the same document', () => {
    const once = parseProject(fixture('v0-legacy-bare.json')).document;
    const twice = parseProject(serializeProject(once, 'now')).document;
    expect(modelMeaning(twice)).toEqual(modelMeaning(once));
  });
});

describe('persistence: project store', () => {
  it('autosave never replaces a newer recovery copy with an older one', async () => {
    const store = new MemoryProjectStore();
    expect(await store.putAutosave({ projectId: 'p', revision: 5, savedAt: 'b', text: 'new' })).toBe(true);
    expect(await store.putAutosave({ projectId: 'p', revision: 4, savedAt: 'a', text: 'old' })).toBe(false);
    expect((await store.getAutosave('p'))!.text).toBe('new');
    await store.clearAutosave('p');
    expect(await store.getAutosave('p')).toBeUndefined();
  });

  it('deleting a project removes its autosave and snapshots', async () => {
    const store = new MemoryProjectStore();
    await store.saveProject({ id: 'p', name: 'P', updatedAt: 'now', text: 'x' });
    await store.putAutosave({ projectId: 'p', revision: 1, savedAt: 'now', text: 'x' });
    await store.addSnapshot('p', 'v1', 'now', 'x');
    await store.deleteProject('p');
    expect(await store.loadProject('p')).toBeUndefined();
    expect(await store.getAutosave('p')).toBeUndefined();
    expect(await store.listSnapshots('p')).toEqual([]);
  });

  it('duplicate refuses a taken id and copies the text when the id is free', async () => {
    const store = new MemoryProjectStore();
    await store.saveProject({ id: 'a', name: 'A', updatedAt: 'now', text: 'body' });
    await store.saveProject({ id: 'b', name: 'B', updatedAt: 'now', text: 'other' });
    expect(await store.duplicateProject('a', 'b', 'Copy', 'later')).toBe(false);
    expect(await store.duplicateProject('a', 'c', 'Copy', 'later')).toBe(true);
    expect(await store.loadProject('c')).toMatchObject({ name: 'Copy', text: 'body' });
  });
});

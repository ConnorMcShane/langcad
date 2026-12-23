// P8-05: an imported sketch is an ordinary sketch. It regenerates, it saves and loads to the same bytes, its file travels with
// the project, and it undoes exactly. A file saved before P8-05 still opens, with no importedFrom.
import { modelMeaning } from '../src/testing/same-model';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addFeature } from '../src/edit/commands';
import { importSourceHashes, parseProject, serializeProject, serializeProjectFile, type ExportBlob } from '../src/persistence/envelope';
import { Regenerator } from '../src/regen';
import { sketchFeatureFromImport, parseSketchFile } from '../src/import2d';
import { sha256HexBytes } from '../src/core/sha256';
import { DocumentStore } from '../src/store/document-store';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import type { ModelDocument, SketchFeature } from '../src/schema/types';

const STAMP = '2026-12-18T00:00:00.000Z';
const fixtureDir = join(__dirname, 'fixtures');
const importFixture = (name: string): Uint8Array => new Uint8Array(readFileSync(join(fixtureDir, 'import2d', name)));

/** A sketch made by the import, from a checked-in file: the file's bytes are the blob. */
function importedSketch(id: string, fileName: string): { sketch: SketchFeature; blob: ExportBlob } {
  const bytes = importFixture(fileName);
  const parsed = parseSketchFile(fileName, bytes);
  if (!parsed.ok) throw new Error(`${fileName} did not import: ${parsed.message}`);
  const sha256 = sha256HexBytes(bytes);
  return { sketch: sketchFeatureFromImport(id, parsed.parsed, { sha256, bytes: bytes.byteLength }), blob: { sha256, bytes } };
}

function withSketch(sketch: SketchFeature): ModelDocument {
  return { ...sampleDocument(), features: [...sampleDocument().features, sketch] };
}

describe('P8-05 an imported sketch regenerates like any sketch', () => {
  it('a DXF sketch builds with the fake kernel and solver, and is recomputed once', async () => {
    const { sketch } = importedSketch('imp_plate', 'plate.dxf');
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const run = await regen.regenerate(withSketch(sketch), { generation: 1 });
    expect(run.current.features.get('imp_plate')).toEqual({ state: 'ok' });
    expect(run.current.status).toBe('ok');
    expect(run.current.stats.recomputed).toContain('imp_plate');
  });

  it('an imported sketch is never refused as unbuilt: it holds no extra entities', () => {
    const { sketch } = importedSketch('imp_svg', 'plate.svg');
    expect(sketch.extraEntities).toBeUndefined();
    expect(sketch.importedFrom?.format).toBe('svg');
  });
});

describe('P8-05 save, load and undo round-trip an imported sketch', () => {
  it('the sketch and its file save to one file and load back exactly, with the same bytes', () => {
    const { sketch, blob } = importedSketch('imp_plate', 'plate.dxf');
    const doc = withSketch(sketch);
    const text = serializeProjectFile(doc, STAMP, [blob]);
    const envelope = JSON.parse(text) as { formatVersion: number };
    expect(envelope.formatVersion).toBe(3);
    const back = parseProject(text);
    expect(modelMeaning(back.document)).toEqual(modelMeaning(doc));
    expect(back.document.features.at(-1)).toMatchObject({ importedFrom: { format: 'dxf', units: 'mm', sha256: blob.sha256, storage: 'blob' } });
    expect(back.blobs).toHaveLength(1);
    expect(back.blobs[0]!.sha256).toBe(blob.sha256);
    expect(Array.from(back.blobs[0]!.bytes)).toEqual(Array.from(blob.bytes));
    expect(serializeProjectFile(back.document, STAMP, back.blobs)).toBe(text);
  });

  it('the file of an imported sketch is named by the sketch, so it is carried in the blobs section and nowhere else', () => {
    const { sketch, blob } = importedSketch('imp_plate', 'plate.dxf');
    const doc = withSketch(sketch);
    expect(importSourceHashes(doc)).toEqual([blob.sha256]);
    // The document holds the reference (name, size, hash). The file's own bytes, in base64, are not in it.
    const inline = Buffer.from(blob.bytes).toString('base64').slice(0, 40);
    expect(serializeProject(doc, STAMP)).not.toContain(inline);
  });

  it('a file that leaves out the sketch file is refused', () => {
    const { sketch, blob } = importedSketch('imp_plate', 'plate.dxf');
    const text = serializeProjectFile(withSketch(sketch), STAMP, [blob]);
    const raw = JSON.parse(text) as { blobs: unknown[] };
    raw.blobs = [];
    expect(() => parseProject(JSON.stringify(raw))).toThrow(/imports a file \(.*\) that is not in its blobs section/);
  });

  it('a sketch file cannot be exported without its bytes', () => {
    const { sketch } = importedSketch('imp_plate', 'plate.dxf');
    expect(() => serializeProjectFile(withSketch(sketch), STAMP, [])).toThrow(/is not among the blobs/);
  });

  it('adding the imported sketch, then undo and redo, returns exactly the states it passed through', async () => {
    const { sketch } = importedSketch('imp_plate', 'plate.dxf');
    const store = new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document: sampleDocument() });
    await store.rebuild();
    const before = structuredClone(store.document);
    await store.apply('import plate.dxf', 'user', (d) => addFeature(d, sketch));
    await store.rebuild();
    const after = structuredClone(store.document);
    expect(after.features.at(-1)).toEqual(sketch);
    await store.undo();
    expect(store.document).toEqual(before);
    await store.redo();
    expect(store.document).toEqual(after);
  });
});

describe('P8-05 a file saved before this build still opens', () => {
  it('v1-sample.json opens with no imported sketch in it, and saves as the same model', () => {
    const text = readFileSync(join(fixtureDir, 'v1-sample.json'), 'utf8');
    const { document, savedAt, blobs } = parseProject(text);
    expect(blobs).toEqual([]);
    expect(importSourceHashes(document)).toEqual([]);
    for (const f of document.features) {
      if (f.kind === 'sketch') expect(f).not.toHaveProperty('importedFrom');
    }
    expect(modelMeaning(parseProject(serializeProject(document, savedAt!)).document)).toEqual(modelMeaning(document));
  });
});

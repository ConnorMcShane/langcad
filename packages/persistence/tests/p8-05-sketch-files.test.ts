// P8-05: a DXF or SVG import is a sketch whose file is kept in the file store like a body import's. The file travels with the
// project when it is exported, a fresh repository gets it back by hash, and a project with a sketch import is version 2.

import { parseProject } from '@cad/document';
import { describe, expect, it } from 'vitest';
import { emptyDocument, parseSketchFile, sha256HexBytes, sketchFeatureFromImport, type ModelDocument } from '@cad/document';
import { createMemoryRepository } from '../src/testing';
import { writerFor } from './helpers';

const DXF_TEXT = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '10', '21', '0', '0', 'ENDSEC', '0', 'EOF'].join('\r\n') + '\r\n';
const DXF = new TextEncoder().encode(DXF_TEXT);

/** A project whose only feature is a sketch made from DXF bytes, as the modelling layer makes it. */
function documentWithSketch(bytes: Uint8Array, name: string): ModelDocument {
  const parsed = parseSketchFile('plate.dxf', bytes);
  if (!parsed.ok) throw new Error(`the test file did not import: ${parsed.message}`);
  const sketch = sketchFeatureFromImport('imp2d_test', parsed.parsed, { sha256: sha256HexBytes(bytes), bytes: bytes.byteLength });
  return { ...emptyDocument('plate-project', name), features: [sketch] };
}

describe('P8-05 a sketch import is carried by the project file', () => {
  it('exports one file with the DXF bytes, and a fresh repository gets the sketch and its file back', async () => {
    const source = createMemoryRepository();
    const created = await source.repository.create('Plate', documentWithSketch(DXF, 'Plate'));
    if (!created.ok) throw new Error(`create failed: ${created.error.message}`);
    const { token } = await writerFor(source, created.value.id);
    const stored = await source.repository.storeFile(token, DXF);
    expect(stored).toMatchObject({ ok: true, value: { sha256: sha256HexBytes(DXF), stored: true } });

    const exported = await source.repository.exportFile(created.value.id);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const env = JSON.parse(exported.value.text);
    expect(env.formatVersion).toBe(3);
    expect(env.blobs.map((b: { sha256: string }) => b.sha256)).toEqual([sha256HexBytes(DXF)]);

    const target = createMemoryRepository();
    const imported = await target.repository.importFile(exported.value.text);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(await target.projects.listBlobs()).toEqual([{ sha256: sha256HexBytes(DXF), bytes: DXF.byteLength }]);
    const back = await target.repository.readFile(sha256HexBytes(DXF));
    expect(back.ok && Array.from(back.value)).toEqual(Array.from(DXF));

    const record = await target.projects.loadProject(imported.value.id);
    const doc = parseProject(record!.text).document;
    expect(doc.features[0]).toMatchObject({ kind: 'sketch', importedFrom: { format: 'dxf', sha256: sha256HexBytes(DXF), storage: 'blob' } });
  });

  it('a sketch import whose file is not in the store cannot be exported, and the refusal names the file again', async () => {
    const h = createMemoryRepository();
    const created = await h.repository.create('Lost plate', documentWithSketch(DXF, 'Lost plate'));
    if (!created.ok) throw new Error(`create failed: ${created.error.message}`);
    const r = await h.repository.exportFile(created.value.id);
    expect(r).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(!r.ok && r.error.message).toMatch(/Import that file again/);
  });
});

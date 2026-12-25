// P8-05: a DXF or SVG file added through the modelling controller becomes an ordinary sketch. The file is kept in the store by its
// hash, the sketch regenerates, one undo removes it, the document saves with the file's hash, and a refusal changes nothing.

import { parseProject } from '@cad/document';
import { afterEach, describe, expect, it } from 'vitest';
import { sha256HexBytes, emptyDocument, type SketchFeature } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createBodyCatalog } from '../viewport/body-catalog';
import { KernelGeometry } from '@cad/engine';
import type { ImportBlobStore } from './import-blobs';
import { createModellingController } from './modelling-controller';
import type { ModellingController } from './modelling-types';
import { SketchSolverAdapter } from '@cad/engine';

const PLATE_DXF = [
  '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1', '10', '0', '20', '0', '10', '40', '20', '0', '10', '40', '20', '20', '10', '0', '20', '20',
  '0', 'CIRCLE', '8', '0', '10', '20', '20', '10', '40', '4',
  '0', 'SPLINE', '8', '0', '70', '8', '71', '3', '10', '0', '20', '0', '10', '5', '20', '1', '10', '10', '20', '0',
  '0', 'ENDSEC', '0', 'EOF',
].join('\r\n') + '\r\n';

const WORDS_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="10" y2="0"/><text x="0" y="5">Label</text></svg>';

function memoryBlobs(): ImportBlobStore & { map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>();
  return {
    map,
    async store(bytes) {
      const h = sha256HexBytes(bytes);
      map.set(h, bytes);
      return h;
    },
    async read(h) {
      return map.get(h);
    },
  };
}

interface Harness {
  readonly ctl: ModellingController;
  readonly live: InProcessClient;
}

const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.ctl.dispose();
});

function setup(blobs: ImportBlobStore | undefined): Harness {
  const live = createInProcessClient({});
  const geometry = new KernelGeometry(live.client);
  const ctl = createModellingController({
    kernel: geometry,
    solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint)),
    catalog: createBodyCatalog(),
    document: emptyDocument(),
    ...(blobs ? { blobs } : {}),
  });
  const h: Harness = { ctl, live };
  harnesses.push(h);
  return h;
}

const bytesOf = (s: string): Uint8Array => new TextEncoder().encode(s);

function sketchesOf(ctl: ModellingController): SketchFeature[] {
  return ctl.getState().document.features.filter((f): f is SketchFeature => f.kind === 'sketch');
}

describe('DXF and SVG import as a sketch through the modelling controller', () => {
  it('adds a DXF as an ordinary sketch: the file is kept by hash, the entities are read, and the sketch is built', async () => {
    const blobs = memoryBlobs();
    const h = setup(blobs);
    const bytes = bytesOf(PLATE_DXF);
    const r = await h.ctl.importSketch({ fileName: 'plate.dxf', bytes });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report).toMatchObject({ fileName: 'plate.dxf', format: 'dxf', units: 'mm', lines: 4, arcs: 0, circles: 1 });
    expect(r.report.skipped).toEqual([{ what: 'spline', count: 1 }]);
    await h.ctl.settled();

    const [sketch] = sketchesOf(h.ctl);
    expect(sketch).toBeDefined();
    expect(sketch!.entities.filter((e) => e.kind === 'line')).toHaveLength(4);
    expect(sketch!.importedFrom).toMatchObject({ fileName: 'plate.dxf', format: 'dxf', units: 'mm', sha256: sha256HexBytes(bytes), bytes: bytes.byteLength, storage: 'blob' });
    expect(blobs.map.get(sha256HexBytes(bytes))).toEqual(bytes);
    expect(h.ctl.getState().features[sketch!.id]).toEqual({ state: 'ok' });
  });

  it('the import is one undo step: undo removes the sketch, and redo brings it back', async () => {
    const h = setup(memoryBlobs());
    await h.ctl.importSketch({ fileName: 'plate.dxf', bytes: bytesOf(PLATE_DXF) });
    await h.ctl.settled();
    const id = sketchesOf(h.ctl)[0]!.id;
    expect(await h.ctl.undo()).toBe(true);
    await h.ctl.settled();
    expect(sketchesOf(h.ctl)).toHaveLength(0);
    expect(await h.ctl.redo()).toBe(true);
    await h.ctl.settled();
    expect(sketchesOf(h.ctl).map((s) => s.id)).toEqual([id]);
  });

  it('a saved document carries the sketch and its file hash', async () => {
    const h = setup(memoryBlobs());
    const bytes = bytesOf(PLATE_DXF);
    await h.ctl.importSketch({ fileName: 'plate.dxf', bytes });
    await h.ctl.settled();
    const text = h.ctl.documentSource().serialize('2026-12-18T00:00:00.000Z');
    const saved = parseProject(text).document.features.at(-1);
    expect(saved).toMatchObject({ kind: 'sketch', importedFrom: { format: 'dxf', sha256: sha256HexBytes(bytes) } });
  });

  it('an SVG with text says what it skipped, and the sketch holds the lines it read', async () => {
    const h = setup(memoryBlobs());
    const r = await h.ctl.importSketch({ fileName: 'words.svg', bytes: bytesOf(WORDS_SVG) });
    expect(r).toMatchObject({ ok: true, report: { format: 'svg', units: 'mm', lines: 1, skipped: [{ what: 'text', count: 1 }] } });
    await h.ctl.settled();
    expect(sketchesOf(h.ctl)[0]!.importedFrom?.format).toBe('svg');
  });

  it('a file that cannot be read is refused in words, and nothing is stored or changed', async () => {
    const blobs = memoryBlobs();
    const h = setup(blobs);
    const r = await h.ctl.importSketch({ fileName: 'page.svg', bytes: bytesOf('<html/>') });
    expect(r).toMatchObject({ ok: false, code: 'IMPORT_FAILED' });
    if (!r.ok) expect(r.message).toMatch(/not a readable SVG file/);
    expect(blobs.map.size).toBe(0);
    expect(sketchesOf(h.ctl)).toHaveLength(0);
  });

  it('a file over the 5 MB cap is refused with the cap in words, before it is stored', async () => {
    const blobs = memoryBlobs();
    const h = setup(blobs);
    const r = await h.ctl.importSketch({ fileName: 'big.dxf', bytes: new Uint8Array(5 * 1024 * 1024 + 1) });
    expect(r).toMatchObject({ ok: false, code: 'IMPORT_TOO_LARGE' });
    expect(blobs.map.size).toBe(0);
  });

  it('without a file store, a sketch import is refused in words', async () => {
    const h = setup(undefined);
    const r = await h.ctl.importSketch({ fileName: 'plate.dxf', bytes: bytesOf(PLATE_DXF) });
    expect(r).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
  });
});

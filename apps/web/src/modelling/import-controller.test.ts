// P7-04: Import through the modelling controller, over the real kernel (in-process worker). An STL cube is read, the
// feature is named by its file's hash, the file is kept in the store, and a replace rebuilds the features after it.

import { afterEach, describe, expect, it } from 'vitest';
import { sha256HexBytes, emptyDocument, type ImportFeature } from '@cad/document';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { createBodyCatalog } from '../viewport/body-catalog';
import { KernelGeometry } from '@cad/engine';
import type { ImportBlobStore } from './import-blobs';
import { createModellingController } from './modelling-controller';
import type { ModellingController } from './modelling-types';
import { SketchSolverAdapter } from '@cad/engine';

/** A binary STL of a closed cube with the given side (mm), outward winding. */
function cubeStl(side: number): Uint8Array {
  const p = (x: number, y: number, z: number) => [x * side, y * side, z * side];
  const quads = [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)],
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
  ];
  const tris: number[][][] = [];
  for (const [a, b, c, d] of quads) tris.push([a!, b!, c!], [a!, c!, d!]);
  const out = new Uint8Array(84 + 50 * tris.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, i) => {
    const o = 84 + 50 * i;
    const u = [0, 1, 2].map((k) => t[1]![k]! - t[0]![k]!);
    const w = [0, 1, 2].map((k) => t[2]![k]! - t[0]![k]!);
    const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const len = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    [...n.map((x) => x / len), ...t.flat()].forEach((v, c) => dv.setFloat32(o + 4 * c, v, true));
  });
  return out;
}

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
  readonly phases: (string | null)[];
}

const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.ctl.dispose();
});

function setup(blobs: ImportBlobStore | undefined, document = emptyDocument()): Harness {
  const live = createInProcessClient({});
  const geometry = new KernelGeometry(live.client);
  const phases: (string | null)[] = [];
  const ctl = createModellingController({
    kernel: geometry,
    solver: new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint)),
    catalog: createBodyCatalog(),
    document,
    ...(blobs ? { blobs } : {}),
    importProgress: (listener) =>
      geometry.subscribeImportProgress((p) => {
        phases.push(p ? p.phase : null);
        listener(p);
      }),
  });
  const h: Harness = { ctl, live, phases };
  harnesses.push(h);
  return h;
}

function importsOf(ctl: ModellingController): ImportFeature[] {
  return ctl.getState().document.features.filter((f): f is ImportFeature => f.kind === 'import');
}

describe('Import through the modelling controller', () => {
  it('adds an STL cube as an Import feature: the file is kept by hash and the body is built', async () => {
    const blobs = memoryBlobs();
    const h = setup(blobs);
    const bytes = cubeStl(10);
    const r = await h.ctl.addImport({ fileName: 'cube.stl', format: 'stl', units: 'mm', bytes });
    expect(r).toEqual({ ok: true });
    await h.ctl.settled();
    const [imp] = importsOf(h.ctl);
    expect(imp).toBeDefined();
    expect(imp!.source).toMatchObject({ fileName: 'cube.stl', format: 'stl', units: 'mm', sha256: sha256HexBytes(bytes), bytes: bytes.byteLength, storage: 'blob' });
    expect(blobs.map.get(sha256HexBytes(bytes))).toEqual(bytes);
    expect(h.ctl.getState().features[imp!.id]).toMatchObject({ state: 'ok', summary: expect.stringMatching(/^1 solid/) });
    expect(h.ctl.builtModel().bodies.map((b) => b.bodyId)).toEqual([imp!.id]);
  });

  it('reports each phase of the read while it runs, and ends with null', async () => {
    const h = setup(memoryBlobs());
    await h.ctl.addImport({ fileName: 'cube.stl', format: 'stl', units: 'mm', bytes: cubeStl(5) });
    await h.ctl.settled();
    expect(h.phases).toContain('reading');
    expect(h.phases).toContain('faces');
    expect(h.phases[h.phases.length - 1]).toBeNull();
    expect(h.ctl.getState().importProgress).toBeNull();
  });

  it('a replace points the same feature at the new file, and the body follows it', async () => {
    const h = setup(memoryBlobs());
    await h.ctl.addImport({ fileName: 'v1.stl', format: 'stl', units: 'mm', bytes: cubeStl(10) });
    await h.ctl.settled();
    const id = importsOf(h.ctl)[0]!.id;
    const v2 = cubeStl(20);
    const r = await h.ctl.replaceImport(id, { fileName: 'v2.stl', format: 'stl', units: 'mm', bytes: v2 });
    expect(r).toEqual({ ok: true });
    await h.ctl.settled();
    const imps = importsOf(h.ctl);
    expect(imps.map((f) => f.id)).toEqual([id]);
    expect(imps[0]!.name).toBe('v2.stl');
    expect(imps[0]!.source.sha256).toBe(sha256HexBytes(v2));
    const body = h.ctl.builtModel().bodies.find((b) => b.bodyId === id)!;
    expect(body.bounds.max[0] - body.bounds.min[0]).toBeCloseTo(20, 6);
  });

  it('refuses an import with no file store, in words, and changes nothing', async () => {
    const h = setup(undefined);
    const r = await h.ctl.addImport({ fileName: 'cube.stl', format: 'stl', units: 'mm', bytes: cubeStl(10) });
    expect(r).toMatchObject({ ok: false, code: 'UNAVAILABLE' });
    expect(importsOf(h.ctl)).toEqual([]);
  });

  it('refuses an empty file and a file over the limit, with the size in words', async () => {
    const h = setup(memoryBlobs());
    expect(await h.ctl.addImport({ fileName: 'empty.stl', format: 'stl', units: 'mm', bytes: new Uint8Array(0) })).toMatchObject({ ok: false, code: 'IMPORT_FAILED' });
    const big = await h.ctl.addImport({ fileName: 'big.stl', format: 'stl', units: 'mm', bytes: new Uint8Array(50 * 1024 * 1024 + 1) });
    expect(big).toMatchObject({ ok: false, code: 'IMPORT_TOO_LARGE' });
    expect(!big.ok && big.message).toBe('big.stl is 50.0 MB. The limit is 50.0 MB.');
    expect(importsOf(h.ctl)).toEqual([]);
  });

  it('a file store that fails is reported in words, and no feature is added', async () => {
    const failing: ImportBlobStore = {
      store: async () => {
        throw new Error('the browser refused to keep the file (quota)');
      },
      read: async () => undefined,
    };
    const h = setup(failing);
    const r = await h.ctl.addImport({ fileName: 'cube.stl', format: 'stl', units: 'mm', bytes: cubeStl(10) });
    expect(r).toEqual({ ok: false, code: 'STORE_FAILED', message: 'the browser refused to keep the file (quota)' });
    expect(importsOf(h.ctl)).toEqual([]);
  });

  it('a project opened where its file is not in the store: the feature is an error in words, not a guess', async () => {
    const first = setup(memoryBlobs());
    await first.ctl.addImport({ fileName: 'cube.stl', format: 'stl', units: 'mm', bytes: cubeStl(10) });
    await first.ctl.settled();
    const doc = first.ctl.getState().document;
    const id = importsOf(first.ctl)[0]!.id;
    // A new session with the same document and an empty file store: nothing is cached, so the file is looked for and not found.
    const second = setup(memoryBlobs(), doc);
    await second.ctl.rebuild();
    await second.ctl.settled();
    const state = second.ctl.getState().features[id];
    expect(state).toMatchObject({ state: 'error' });
    expect((state as { message: string }).message).toMatch(/cube\.stl is not in this project's file store/);
    expect(second.ctl.builtModel().bodies).toEqual([]);
  });
});

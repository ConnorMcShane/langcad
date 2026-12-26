// P7-04: an Import feature built by the document engine on the real kernel. The bytes come from an in-memory blob store, as the
// app's IndexedDB store would supply them. Each test checks the result and which features were recomputed.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenRun } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { type BooleanFeature, emptyDocument, type Feature, type ImportFeature, type ImportFormat, type ImportUnits, type ModelDocument } from '@cad/language';
import { sha256HexBytes } from '../src/core/sha256';
import type { BlobSource } from '../src/contracts/kernel';
import { RealKernel, volumeOf } from './support/real-kernel';
import { cubeStl, stepInchesNamed, stepWithSheet } from './support/import-files';

let kernel: RealKernel;
const regens: Regenerator[] = [];

beforeAll(async () => {
  kernel = await RealKernel.create();
});

afterAll(async () => {
  for (const r of regens) await r.dispose();
  await kernel.dispose();
});

function newRegen(): Regenerator {
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  return regen;
}

/** An in-memory blob store, by SHA-256. Counts reads, so a test can see whether the bytes were fetched again. */
function blobStore(files: readonly Uint8Array[] = []): { source: BlobSource; put(bytes: Uint8Array): string; reads: { count: number }; map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>();
  const reads = { count: 0 };
  const put = (bytes: Uint8Array): string => {
    const h = sha256HexBytes(bytes);
    map.set(h, bytes);
    return h;
  };
  for (const f of files) put(f);
  const source: BlobSource = async (h) => {
    reads.count++;
    return map.get(h);
  };
  return { source, put, reads, map };
}

function importFeature(id: string, fileName: string, format: ImportFormat, units: ImportUnits, bytes: Uint8Array, suppressed = false): ImportFeature {
  return {
    id,
    kind: 'import',
    name: fileName,
    suppressed,
    source: { fileName, format, units, sha256: sha256HexBytes(bytes), bytes: bytes.byteLength, storage: 'blob' },
  };
}

function docWith(features: readonly Feature[]): ModelDocument {
  return { ...emptyDocument(), features };
}

function run(regen: Regenerator, doc: ModelDocument, blobs: BlobSource, generation = 1): Promise<RegenRun> {
  return regen.regenerate(doc, { generation, blobs });
}

describe('Import: STEP with names, colours and inches', () => {
  it('one feature makes one body holding both solids, with the parts named and the volume in mm^3', async () => {
    const step = await stepInchesNamed();
    const store = blobStore([step]);
    const doc = docWith([importFeature('imp', 'parts.step', 'step', 'mm', step)]);
    const r = await run(newRegen(), doc, store.source);
    expect(r.current.features.get('imp')).toEqual({ state: 'ok', summary: '2 solids: Block, Pin' });
    const body = r.current.bodies.get('imp')!;
    expect(body.parts?.map((p) => p.name)).toEqual(['Block', 'Pin']);
    expect(body.solids).toBe(2);
    expect(body.sewn).toBe(true);
    expect(body.volume).toBeCloseTo(50.8 * 25.4 * 12.7 + 6.35 ** 3, 0);
    expect(volumeOf(kernel, body.token)).toBeCloseTo(body.volume!, 0);
  });

  it('says in the list when loose surfaces of the file were left out', async () => {
    const bytes = await stepWithSheet();
    const store = blobStore([bytes]);
    const r = await newRegen().regenerate(docWith([importFeature('imp', 'cube.step', 'step', 'mm', bytes)]), { generation: 1, blobs: store.source });
    expect(r.current.features.get('imp')).toEqual({ state: 'ok', summary: '1 solid: Cube. 1 loose surface in the file left out' });
    expect(r.current.bodies.get('imp')).toMatchObject({ sewn: true, solids: 1 });
  });

  it('a second regeneration of the same document does not read the file or the kernel again for the import', async () => {
    const step = await stepInchesNamed();
    const store = blobStore([step]);
    const doc = docWith([importFeature('imp', 'parts.step', 'step', 'mm', step)]);
    const regen = newRegen();
    await run(regen, doc, store.source, 1);
    const before = store.reads.count;
    const again = await run(regen, doc, store.source, 2);
    expect(again.current.stats.recomputed).not.toContain('imp');
    expect(store.reads.count).toBe(before);
  });

  it('the same file, built again in a new engine, gives the same face keys', async () => {
    const step = await stepInchesNamed();
    const store = blobStore([step]);
    const doc = docWith([importFeature('imp', 'parts.step', 'step', 'mm', step)]);
    const a = (await run(newRegen(), doc, store.source)).current.bodies.get('imp')!;
    const b = (await run(newRegen(), doc, store.source)).current.bodies.get('imp')!;
    expect(a.tracked.items.map((i) => `${i.kind}:${i.key}`)).toEqual(b.tracked.items.map((i) => `${i.kind}:${i.key}`));
    expect(a.tracked.items.filter((i) => i.kind === 'face').length).toBe(12);
  });
});

describe('Import: a file that is missing or not the one made from', () => {
  it('a missing file is an error in words, naming the file, and no body is made', async () => {
    const cube = cubeStl(10);
    const doc = docWith([importFeature('imp', 'cube.stl', 'stl', 'mm', cube)]);
    const r = await run(newRegen(), doc, blobStore().source);
    const state = r.current.features.get('imp');
    expect(state).toMatchObject({ state: 'error', code: 'BLOB_MISSING' });
    expect((state as { message: string }).message).toMatch(/cube\.stl is not in this project's file store/);
    expect(r.current.bodies.has('imp')).toBe(false);
  });

  it('a stored copy that does not match the recorded hash is refused, not built', async () => {
    const cube = cubeStl(10);
    const other = cubeStl(12);
    const doc = docWith([importFeature('imp', 'cube.stl', 'stl', 'mm', cube)]);
    const store = blobStore();
    store.map.set(sha256HexBytes(cube), other); // the bytes under this hash are not the file
    const r = await run(newRegen(), doc, store.source);
    expect(r.current.features.get('imp')).toMatchObject({ state: 'error', code: 'BLOB_MISMATCH' });
  });
});

describe('Import: a mesh that does not close', () => {
  it('an open STL is a body that cannot be cut or combined: the boolean is refused in words', async () => {
    const open = cubeStl(10, [0, 0, 0], true);
    const tool = cubeStl(6, [5, 5, 5]);
    const store = blobStore([open, tool]);
    const doc = docWith([
      importFeature('open', 'open.stl', 'stl', 'mm', open),
      importFeature('tool', 'tool.stl', 'stl', 'mm', tool),
      { id: 'cut', kind: 'boolean', name: 'Cut', suppressed: false, op: 'subtract', target: 'open', tools: ['tool'] } as BooleanFeature,
    ]);
    const r = await run(newRegen(), doc, store.source);
    expect(r.current.bodies.get('open')?.sewn).toBe(false);
    expect(r.current.features.get('open')).toMatchObject({ state: 'ok', summary: expect.stringContaining('not a closed solid') });
    const cut = r.current.features.get('cut');
    expect(cut).toMatchObject({ state: 'error', code: 'UNSEWN_MESH' });
    expect((cut as { message: string }).message).toMatch(/needs a closed solid.*can be shown and measured by its box/);
  });

  it('an open STL used as the tool of a boolean is refused the same way', async () => {
    const solid = cubeStl(10);
    const open = cubeStl(6, [5, 5, 5], true);
    const store = blobStore([solid, open]);
    const doc = docWith([
      importFeature('solid', 'solid.stl', 'stl', 'mm', solid),
      importFeature('open', 'open.stl', 'stl', 'mm', open),
      { id: 'cut', kind: 'boolean', name: 'Cut', suppressed: false, op: 'subtract', target: 'solid', tools: ['open'] } as BooleanFeature,
    ]);
    const r = await run(newRegen(), doc, store.source);
    expect(r.current.features.get('cut')).toMatchObject({ state: 'error', code: 'UNSEWN_MESH' });
  });
});

describe('Import: sewn meshes behave as solids', () => {
  it('two overlapping sewn cubes combine to the union volume, 1000 + 1000 - 125 mm^3', async () => {
    const a = cubeStl(10);
    const b = cubeStl(10, [5, 5, 5]);
    const store = blobStore([a, b]);
    const doc = docWith([
      importFeature('a', 'a.stl', 'stl', 'mm', a),
      importFeature('b', 'b.stl', 'stl', 'mm', b),
      { id: 'u', kind: 'boolean', name: 'Union', suppressed: false, op: 'union', target: 'a', tools: ['b'] } as BooleanFeature,
    ]);
    const r = await run(newRegen(), doc, store.source);
    expect(r.current.features.get('u')).toMatchObject({ state: 'ok' });
    const body = r.current.bodies.get('a')!;
    // The result of a boolean is a solid: it carries no mesh flag, so it is not marked unsewn.
    expect(body.sewn).not.toBe(false);
    expect(volumeOf(kernel, body.token)).toBeCloseTo(1875, 0);
  });

  it('a file replaced by another one is built again: its body is the new file, and nothing is guessed about the old faces', async () => {
    const first = cubeStl(10);
    const second = cubeStl(20);
    const store = blobStore([first, second]);
    const regen = newRegen();
    const v1 = await run(regen, docWith([importFeature('imp', 'part.stl', 'stl', 'mm', first)]), store.source, 1);
    const v2 = await run(regen, docWith([importFeature('imp', 'part.stl', 'stl', 'mm', second)]), store.source, 2);
    expect(v2.current.stats.recomputed).toContain('imp');
    expect(v2.current.bodies.get('imp')!.bounds.max[0]).toBeCloseTo(20, 6);
    const oldKeys = new Set(v1.current.bodies.get('imp')!.tracked.items.map((i) => i.key));
    const newKeys = v2.current.bodies.get('imp')!.tracked.items.map((i) => i.key);
    // A different file has different faces: no key of the old file is reused for a face that changed size.
    expect(newKeys.some((k) => oldKeys.has(k))).toBe(false);
  });
});

describe('Import: delete part and split of an imported body, and unsewn meshes in a split', () => {
  const XY = { kind: 'origin' as const, plane: 'XY' as const };
  const mid: Feature = { id: 'mid', name: 'Mid plane', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: XY, distance: { expr: '5 mm' } } } as Feature;
  const split = (target: string, id = 'sp'): Feature => ({ id, name: 'Split 1', kind: 'split', suppressed: false, target, plane: { kind: 'referencePlane', featureId: 'mid' }, keep: 'both', flip: false } as Feature);

  it('a split of a sewn imported cube makes two bodies, one on each side of the plane', async () => {
    const cube = cubeStl(10);
    const store = blobStore([cube]);
    const doc = docWith([importFeature('imp', 'cube.stl', 'stl', 'mm', cube), mid, split('imp')]);
    const r = await run(newRegen(), doc, store.source);
    expect(r.current.features.get('sp')).toEqual({ state: 'ok' });
    expect(r.current.bodies.get('imp')!.bounds.max[2]).toBeCloseTo(5, 6);
    expect(r.current.bodies.get('sp')!.bounds.min[2]).toBeCloseTo(5, 6);
  });

  it('a split of an open STL is refused in words, with the reason in its own feature', async () => {
    const open = cubeStl(10, [0, 0, 0], true);
    const store = blobStore([open]);
    const doc = docWith([importFeature('open', 'open.stl', 'stl', 'mm', open), mid, split('open')]);
    const r = await run(newRegen(), doc, store.source);
    const sp = r.current.features.get('sp') as { state: string; code?: string; message?: string };
    expect(sp).toMatchObject({ state: 'error', code: 'UNSEWN_MESH' });
    expect(sp.message).toMatch(/The split of "Split 1" needs a closed solid/);
  });

  it('deleting an imported body removes it, and a split of that body after the delete is refused by name', async () => {
    const cube = cubeStl(10);
    const store = blobStore([cube]);
    const del: Feature = { id: 'del', name: 'Delete part 1', kind: 'deleteBody', suppressed: false, bodies: ['imp'] } as Feature;
    const doc = docWith([importFeature('imp', 'cube.stl', 'stl', 'mm', cube), del]);
    const r = await run(newRegen(), doc, store.source);
    expect(r.current.bodies.has('imp')).toBe(false);
    expect(r.current.features.get('del')).toEqual({ state: 'ok' });

    const doc2 = docWith([importFeature('imp', 'cube.stl', 'stl', 'mm', cube), del, mid, split('imp')]);
    const r2 = await run(newRegen(), doc2, store.source);
    const sp = r2.current.features.get('sp') as { state: string; code?: string; message?: string };
    expect(sp).toMatchObject({ state: 'error', code: 'BODY_DELETED' });
    expect(sp.message).toContain('"Delete part 1" deleted it');
  });
});

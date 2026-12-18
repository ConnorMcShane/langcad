// P7-03 threads on imported bodies (P7-04 files): a thread needs a closed solid, and a round face to thread. An open mesh is
// refused in words; a sewn mesh has no cylinder face, so its thread is refused in words too. Real kernel.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenRun } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { emptyDocument } from '../src/samples/block-part';
import type { Feature, ImportFeature, ModelDocument, ThreadFeature } from '../src/schema/types';
import { sha256HexBytes } from '../src/core/sha256';
import type { BlobSource } from '../src/contracts/kernel';
import { RealKernel } from './support/real-kernel';
import { cubeStl } from './support/import-files';

let kernel: RealKernel;
const regens: Regenerator[] = [];

beforeAll(async () => {
  kernel = await RealKernel.create();
});

afterAll(async () => {
  for (const r of regens) await r.dispose();
  await kernel.dispose();
});

function blobStore(files: readonly Uint8Array[]): BlobSource {
  const map = new Map<string, Uint8Array>();
  for (const f of files) map.set(sha256HexBytes(f), f);
  return async (h) => map.get(h);
}

function importFeature(id: string, bytes: Uint8Array): ImportFeature {
  return {
    id,
    kind: 'import',
    name: `${id}.stl`,
    suppressed: false,
    source: { fileName: `${id}.stl`, format: 'stl', units: 'mm', sha256: sha256HexBytes(bytes), bytes: bytes.byteLength, storage: 'blob' },
  } as ImportFeature;
}

function thread(target: string): ThreadFeature {
  return {
    id: 'th',
    name: 'Thread 1',
    kind: 'thread',
    suppressed: false,
    target,
    threadType: 'external',
    subject: { kind: 'face', face: `${target}/cap:top` },
    standard: 'ISO-metric',
    size: 'M6',
    pitch: { expr: '1 mm' },
    length: { kind: 'length', value: { expr: '12 mm' } },
    hand: 'right',
    clearance: { expr: '0 mm' },
    representation: 'real',
  } as unknown as ThreadFeature;
}

async function run(features: Feature[], blobs: BlobSource): Promise<RegenRun> {
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  const doc: ModelDocument = { ...emptyDocument(), features };
  return regen.regenerate(doc, { generation: 1, blobs });
}

describe('P7-03 threads on imported bodies', () => {
  it('a thread on an open mesh is refused in words: the body needs a closed solid', async () => {
    const open = cubeStl(10, [0, 0, 0], true);
    const r = await run([importFeature('open', open), thread('open')], blobStore([open]));
    const th = r.current.features.get('th') as { state: string; code?: string; message?: string };
    expect(th).toMatchObject({ state: 'error', code: 'UNSEWN_MESH' });
    expect(th.message).toMatch(/The thread of "Thread 1" needs a closed solid/);
    expect(th.message).toMatch(/can be shown and measured by its box/);
  });

  it('a thread on a face of a sewn imported cube is refused in words: that face is not a cylinder', async () => {
    const solid = cubeStl(10);
    const r = await run([importFeature('solid', solid), thread('solid')], blobStore([solid]));
    const th = r.current.features.get('th') as { state: string; code?: string; message?: string };
    expect(th.state).toBe('error');
    expect(th.code, th.message).toBeDefined();
    expect(th.message ?? '').not.toMatch(/undefined|null|OCCT|TopoDS/);
  });
});

/**
 * File imports on the real kernel (occt-wasm 5.27.0). Every file is made by the test: a STEP file of named, coloured solids in
 * inches (OCCT writes it), STL cubes and a torus, and a 3MF package with two objects. Damaged and oversized files must be
 * refused with a typed error, and the session must still work afterwards.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession, type ImportPhase } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { MAX_IMPORT_BYTES } from '../src/import/limits.js';
import { piecesOfStl } from '../src/import/stl.js';
import { close } from './helpers.js';
import { binaryStl, cubeTriangles, makeZip, modelXml, stepInchesWithNames, stepNestedAssembly, stepWithLooseSheets, threeMf, torusTriangles } from './support/files.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

async function failureOf(p: Promise<unknown>): Promise<KernelError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(KernelError);
    return e as KernelError;
  }
  throw new Error('expected a failure');
}

/** Still works after a failed import: a box can be made and measured. */
async function sessionStillWorks(): Promise<void> {
  const box = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
  close(box.volume, 1000, 1e-9);
  await s.release(box.shape);
}

describe('STEP with names, colours and inches', () => {
  it('reads two named, coloured solids in millimetres, and a body that holds both', async () => {
    const text = await stepInchesWithNames();
    const r = await s.importFile({ format: 'step', units: 'mm', bytes: new TextEncoder().encode(text) });
    expect(r.parts?.map((p) => p.name)).toEqual(['Block', 'Pin']);
    expect(r.parts?.[0]?.colour?.[0]).toBeCloseTo(1, 6);
    expect(r.parts?.[0]?.colour?.[1]).toBeCloseTo(0, 6);
    expect(r.parts?.[1]?.colour?.[2]).toBeCloseTo(1, 6);
    expect(r.parts?.every((p) => p.solids === 1 && p.sewn)).toBe(true);
    expect(r.sewn).toBe(true);
    expect(r.solids).toBe(2);
    // The block is 2 x 1 x 0.5 in and the pin 0.25 in on a side: the file's inches are read as millimetres.
    close(r.volume, 50.8 * 25.4 * 12.7 + 6.35 ** 3, 1e-6, 1e-3);
    close(r.bounds.max[0], 82.55, 1e-6, 1e-3);
    close(r.bounds.min[0], 0, 0, 1e-6);
    await s.release(r.shape);
  });

  it('takes each part of an assembly once, also from a file this app wrote', async () => {
    const made = [];
    for (const x of [10, 20, 30]) made.push((await s.run({ op: 'box', x, y: 10, z: 10 }, [])).shape);
    const text = s.exportStepParts(made.map((token, i) => ({ token, name: `Part ${i + 1}` })), 'Three parts');
    const r = await s.importFile({ format: 'step', units: 'mm', bytes: new TextEncoder().encode(text) });
    expect(r.parts?.map((p) => p.name)).toEqual(['Part 1', 'Part 2', 'Part 3']);
    expect(r.solids).toBe(3);
    close(r.volume, 6000, 1e-9);
    for (const t of [r.shape, ...made]) await s.release(t);
  });

  it('puts the parts of an assembly in an assembly where they stand', async () => {
    const r = await s.importFile({ format: 'step', units: 'mm', bytes: new TextEncoder().encode(await stepNestedAssembly()) });
    expect(r.parts?.map((p) => p.name)).toEqual(['Base', 'Rod', 'Rod']);
    close(r.volume, 2000 + 2 * 40, 1e-9);
    // The first rod reaches from 105 to 115 along X; the second, turned, from 55 to 65 along Y and from -2 to 0 along X.
    close(r.bounds.max[0], 115, 1e-6, 1e-3);
    close(r.bounds.max[1], 65, 1e-6, 1e-3);
    close(r.bounds.min[0], -2, 1e-6, 1e-3);
    close(r.bounds.min[1], 0, 0, 1e-3);
    await s.release(r.shape);
  });

  it('leaves loose surfaces beside the solids out, so the solids can be worked on, and says how many', async () => {
    const bytes = new TextEncoder().encode(await stepWithLooseSheets());
    const before = s.stats().liveHandles;
    const r = await s.importFile({ format: 'step', units: 'mm', bytes });
    expect(r).toMatchObject({ sewn: true, solids: 2, leftOut: 2 });
    expect(r.faces).toHaveLength(12);
    close(r.volume, 2000, 1e-9);
    // The body is a solid like any other: a block can be cut from it.
    const cut = await s.run({ op: 'box', x: 5, y: 5, z: 5 }, []);
    const left = await s.run({ op: 'cut' }, [r.shape, cut.shape]);
    close(left.volume, 1875, 1e-9);
    for (const t of [left.shape, cut.shape, r.shape]) await s.release(t);
    expect(s.stats().liveHandles).toBe(before);
  });

  it('keeps a file that holds only a surface', async () => {
    const r = await s.importFile({ format: 'step', units: 'mm', bytes: new TextEncoder().encode(await stepWithLooseSheets(false)) });
    expect(r).toMatchObject({ sewn: false, solids: 0, volume: 0 });
    expect(r.faces).toHaveLength(1);
    expect(r.leftOut).toBeUndefined();
    await s.release(r.shape);
  });

  it('refuses a file that does not start like STEP, and an empty one', async () => {
    const err = await failureOf(s.importFile({ format: 'step', units: 'mm', bytes: new TextEncoder().encode('just some text') }));
    expect(err.reason).toBe('INVALID_INPUT');
    expect(err.message).toMatch(/does not start like a STEP file/);
    const empty = await failureOf(s.importFile({ format: 'step', units: 'mm', bytes: new Uint8Array(0) }));
    expect(empty.message).toMatch(/empty/);
    await sessionStillWorks();
  });
});

describe('STL meshes', () => {
  it('a closed cube sews into one solid of 1000 mm^3, with its face labels', async () => {
    const stl = binaryStl(cubeTriangles(10));
    const r = await s.importFile({ format: 'stl', units: 'mm', bytes: stl });
    expect(r.sewn).toBe(true);
    expect(r.solids).toBe(1);
    // Faces stay as the triangles that were sewn: a cube's six sides are twelve triangles.
    expect(r.faces.length).toBe(12);
    close(r.volume, 1000, 1e-6, 1e-3);
    close(r.bounds.max[0], 10, 1e-6, 1e-6);
    expect(r.parts).toEqual([{ name: 'Mesh', solids: 1, sewn: true }]);
    await s.release(r.shape);
  });

  /** The same triangles wound the other way: two corners of each change places. */
  const turned = (triangles: Float64Array): Float64Array => {
    const out = triangles.slice();
    for (let t = 0; t < out.length; t += 9) for (let k = 0; k < 3; k++) [out[t + 3 + k], out[t + 6 + k]] = [out[t + 6 + k]!, out[t + 3 + k]!];
    return out;
  };
  const stlOf = (...meshes: Float64Array[]) => ({ format: 'stl' as const, units: 'mm' as const, bytes: binaryStl(Float64Array.from(meshes.flatMap((m) => [...m]))) });

  it('an STL of several parts is that many solids, whichever way each is wound, and can be cut', async () => {
    const before = s.stats().liveHandles;
    const second = cubeTriangles(5, [30, 0, 0]);
    for (const other of [second, turned(second)]) {
      const r = await s.importFile(stlOf(cubeTriangles(10), other));
      expect(r).toMatchObject({ sewn: true, solids: 2 });
      close(r.volume, 1125, 1e-6);
      const box = await s.run({ op: 'box', x: 5, y: 5, z: 5 }, []);
      const cut = await s.run({ op: 'cut' }, [r.shape, box.shape]);
      close(cut.volume, 1000, 1e-6);
      for (const t of [cut.shape, box.shape, r.shape]) await s.release(t);
    }
    expect(s.stats().liveHandles).toBe(before);
  });

  it('a hollow space in a part stays hollow, also with a part in it, and in a file that is wound inside out', async () => {
    const before = s.stats().liveHandles;
    const hollow = [cubeTriangles(10), turned(cubeTriangles(6, [2, 2, 2]))];
    const ball = cubeTriangles(2, [4, 4, 4]);
    for (const [meshes, solids, volume] of [
      [hollow, 1, 1000 - 216],
      [hollow.map(turned), 1, 1000 - 216],
      [[...hollow, ball], 2, 1000 - 216 + 8],
      [[cubeTriangles(10), turned(cubeTriangles(2, [1, 1, 1])), turned(cubeTriangles(3, [5, 5, 5]))], 1, 1000 - 8 - 27],
    ] as const) {
      const r = await s.importFile(stlOf(...meshes));
      expect(r).toMatchObject({ sewn: true, solids });
      close(r.volume, volume, 1e-6);
      await s.release(r.shape);
    }
    expect(s.stats().liveHandles).toBe(before);
  });

  it('a part in the opening of another is no hollow space, though it is wound the other way', async () => {
    // Two blocks that share no edge would be two pieces, so the ring is a torus. The cube stands in its hole.
    const ring = torusTriangles(20, 5, 24, 12);
    const alone = await s.importFile(stlOf(ring));
    const r = await s.importFile(stlOf(ring, turned(cubeTriangles(4, [-2, -2, -2]))));
    expect(r).toMatchObject({ sewn: true, solids: 2 });
    close(r.volume, alone.volume! + 64, 1e-6);
    for (const x of [alone, r]) await s.release(x.shape);
  });

  it('loose triangles are kept as they are', () => {
    const loose = new Float64Array(9 * 2000);
    for (let i = 0; i < 2000; i++) loose.set([3 * i, 0, 0, 3 * i + 1, 0, 0, 3 * i, 1, 0], 9 * i);
    expect(piecesOfStl(binaryStl(loose))).toBeUndefined();
    expect(piecesOfStl(binaryStl(cubeTriangles(10)))).toBeUndefined();
  });

  it('an STL in inches is scaled to millimetres: a 1 in cube is 25.4 mm on a side', async () => {
    const r = await s.importFile({ format: 'stl', units: 'in', bytes: binaryStl(cubeTriangles(1)) });
    close(r.volume, 25.4 ** 3, 1e-6, 1e-2);
    close(r.bounds.max[0], 25.4, 1e-6, 1e-6);
    await s.release(r.shape);
  });

  it('a torus (13,824 triangles) sews to a solid within 0.5 % of its exact volume', async () => {
    // Exact volume of a torus with major radius 30 and minor radius 10: 2 pi^2 R r^2.
    const exact = 2 * Math.PI ** 2 * 30 * 100;
    const t0 = Date.now();
    const r = await s.importFile({ format: 'stl', units: 'mm', bytes: binaryStl(torusTriangles(30, 10, 72, 48)) });
    expect(r.sewn).toBe(true);
    expect(Math.abs(r.volume - exact) / exact).toBeLessThan(0.005);
    expect(Date.now() - t0).toBeLessThan(60_000);
    await s.release(r.shape);
  }, 90_000);

  it('an open mesh (a face left out) is kept as its triangles, unsewn, and is shown by its box', async () => {
    const open = cubeTriangles(10).subarray(0, 12 * 9 - 18); // drop the last two triangles
    const r = await s.importFile({ format: 'stl', units: 'mm', bytes: binaryStl(open) });
    expect(r.sewn).toBe(false);
    expect(r.parts?.[0]?.sewn).toBe(false);
    expect(r.volume).toBe(0);
    close(r.bounds.max[0], 10, 1e-6, 1e-6);
    expect(r.faces.length).toBe(10);
    await s.release(r.shape);
  });

  it('a truncated binary STL is refused in words, and the session still works', async () => {
    const stl = binaryStl(cubeTriangles(10));
    const err = await failureOf(s.importFile({ format: 'stl', units: 'mm', bytes: stl.subarray(0, stl.length - 30) }));
    expect(err.reason).toBe('IMPORT_FAILED');
    expect(err.message).toMatch(/cut short/);
    await sessionStillWorks();
  });

  it('an STL over the 100,000 triangle limit is refused as too large, before any geometry is read', async () => {
    const bytes = new Uint8Array(84 + 50 * 100_001);
    new DataView(bytes.buffer).setUint32(80, 100_001, true);
    const err = await failureOf(s.importFile({ format: 'stl', units: 'mm', bytes }));
    expect(err.reason).toBe('IMPORT_TOO_LARGE');
    expect(err.message).toMatch(/limit is 100,000 triangles/);
  });

  it('a mesh at the limit (100,000 triangles) sews to the right volume, and the time is reported', async () => {
    const t0 = Date.now();
    const r = await s.importFile({ format: 'stl', units: 'mm', bytes: binaryStl(torusTriangles(30, 10, 250, 200)) });
    expect(r.sewn).toBe(true);
    close(r.volume, 2 * Math.PI ** 2 * 30 * 100, 0.005);
    console.log(`import: 100,000 triangles sewn in ${Date.now() - t0} ms`);
    await s.release(r.shape);
  }, 150_000);

  it('a file over the byte limit is refused as too large without being read', async () => {
    const bytes = new Uint8Array(MAX_IMPORT_BYTES + 1);
    const err = await failureOf(s.importFile({ format: 'stl', units: 'mm', bytes }));
    expect(err.reason).toBe('IMPORT_TOO_LARGE');
    expect(err.message).toMatch(/The limit is 50\.0 MB/);
  });
});

describe('3MF packages', () => {
  it('a package with two objects is one body with two solids, each sewn', async () => {
    const cube = [
      [0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10],
    ] as [number, number, number][];
    const tris: [number, number, number][] = [
      [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
    ];
    const zip = threeMf(
      [
        { id: 1, name: 'Plate', vertices: cube, triangles: tris },
        { id: 2, name: 'Block', vertices: cube, triangles: tris },
      ],
      [{ objectid: 1 }, { objectid: 2, transform: '1 0 0 0 1 0 0 0 1 30 0 0' }],
      'millimeter',
    );
    const r = await s.importFile({ format: '3mf', units: 'mm', bytes: zip });
    expect(r.parts?.map((p) => p.name)).toEqual(['Plate', 'Block']);
    expect(r.sewn).toBe(true);
    expect(r.solids).toBe(2);
    close(r.volume, 2000, 1e-6, 1e-3);
    close(r.bounds.max[0], 40, 1e-6, 1e-6);
    await s.release(r.shape);
  });

  it('a 3MF in inches must be asked for as inches: a mismatch is refused in words', async () => {
    const zip = threeMf([{ id: 1, vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], triangles: [[0, 1, 2]] }], [{ objectid: 1 }], 'inch');
    const err = await failureOf(s.importFile({ format: '3mf', units: 'mm', bytes: zip }));
    expect(err.message).toMatch(/declares inch as its unit, but this feature expects millimetre/);
    const info = await s.inspectImport('3mf', zip);
    expect(info.declaredUnits).toBe('in');
    expect(info.triangles).toBe(1);
    await sessionStillWorks();
  });

  it('a damaged 3MF (a corrupt entry) is refused in words, and the session still works', async () => {
    const model = new TextEncoder().encode(modelXml([{ id: 1, vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], triangles: [[0, 1, 2]] }], [{ objectid: 1 }]));
    const zip = makeZip([{ name: '3D/3dmodel.model', data: model, deflate: true, badCrc: true }]);
    const err = await failureOf(s.importFile({ format: '3mf', units: 'mm', bytes: zip }));
    expect(err.reason).toBe('IMPORT_FAILED');
    expect(err.message).toMatch(/fails its checksum/);
    await sessionStillWorks();
  });
});

describe('the import as the worker runs it', () => {
  it('the same file gives the same face labels when it is imported again', async () => {
    const stl = binaryStl(cubeTriangles(10));
    const a = await s.importFile({ format: 'stl', units: 'mm', bytes: stl });
    const b = await s.importFile({ format: 'stl', units: 'mm', bytes: stl });
    expect(a.faces.map((f) => f.origin)).toEqual(b.faces.map((f) => f.origin));
    expect(new Set(a.faces.map((f) => f.origin)).size).toBe(12);
    await s.release(a.shape);
    await s.release(b.shape);
  });

  it('reports its phases in order, and a cancelled import makes nothing and leaves nothing held', async () => {
    const seen: ImportPhase[] = [];
    await s.importFile({ format: 'stl', units: 'mm', bytes: binaryStl(cubeTriangles(10)) }, { progress: (p) => seen.push(p) }).then((r) => s.release(r.shape));
    expect(seen).toEqual(['reading', 'faces', 'checking', 'describing']);

    const before = s.stats();
    const controller = new AbortController();
    controller.abort();
    const err = await failureOf(s.importFile({ format: 'stl', units: 'mm', bytes: binaryStl(cubeTriangles(10)) }, { signal: controller.signal }));
    expect(err.reason).toBe('CANCELLED');
    expect(s.stats().liveHandles).toBe(before.liveHandles);
    expect(s.stats().tokens).toBe(before.tokens);
  });
});

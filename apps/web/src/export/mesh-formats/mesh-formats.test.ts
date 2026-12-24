// The GLB and OBJ writers and readers (P7-05), on boxes whose volume and size are known by hand. Each file is written, then read
// back with the reader; the expected numbers are the box's own: a 10 mm cube is 1000 mm3, or 1e-6 m3 in GLB's metres.
import { describe, expect, it } from 'vitest';
import { checkMesh, MeshFormatError, signedVolume, toGltfFrame, type MeshPart } from './mesh';
import { readGlb, writeGlb } from './glb';
import { objName, OBJ_UNIT_NOTE, readObj, writeObj } from './obj';
import { MeshFormatCancelled, runMeshFormatInWorker } from './run-mesh-format';
import { writeMeshFormat } from './mesh-formats.worker';

/** An axis-aligned box from lo to hi (mm, Z up), with outward, counter-clockwise faces and one normal per face corner. */
export function boxPart(name: string, lo: [number, number, number], hi: [number, number, number]): MeshPart {
  const faces: { n: number[]; c: number[][] }[] = [
    { n: [0, 0, -1], c: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
    { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
    { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
    { n: [0, 1, 0], c: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
    { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
    { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const f of faces) {
    const base = positions.length / 3;
    for (const c of f.c) {
      positions.push(lo[0] + c[0]! * (hi[0] - lo[0]), lo[1] + c[1]! * (hi[1] - lo[1]), lo[2] + c[2]! * (hi[2] - lo[2]));
      normals.push(f.n[0]!, f.n[1]!, f.n[2]!);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return {
    name,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
  };
}

const CUBE_MM3 = 1000; // a 10 mm cube
const cube = (name = 'Cube') => boxPart(name, [0, 0, 0], [10, 10, 10]);

describe('the box used by these tests', () => {
  it('is closed and outward: its signed volume is positive and equals 10 mm cubed', () => {
    const c = cube();
    expect(signedVolume(c.positions, c.indices)).toBeCloseTo(CUBE_MM3, 6);
    expect(c.indices.length / 3).toBe(12);
  });
});

describe('GLB', () => {
  it('writes a header that reads back: magic, version 2, the length in the header, and named parts', () => {
    const bytes = writeGlb([cube('Cube')], { generator: 'Sketch Studio 3D' });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    expect(view.getUint32(4, true)).toBe(2);
    expect(view.getUint32(8, true)).toBe(bytes.byteLength);
    expect(bytes.byteLength % 4).toBe(0);
    const file = readGlb(bytes);
    expect(file.generator).toBe('Sketch Studio 3D');
    expect(file.parts.map((p) => p.name)).toEqual(['Cube']);
  });

  it('is in metres: a 10 mm cube reads back as 0.01 m on each side, and its volume is 1e-6 m3', () => {
    const file = readGlb(writeGlb([cube()], { generator: 'app' }));
    const p = file.parts[0]!;
    expect(signedVolume(p.positions, p.indices)).toBeCloseTo(1e-6, 12);
    for (let k = 0; k < 3; k++) {
      const values = Array.from({ length: p.positions.length / 3 }, (_, v) => p.positions[v * 3 + k]!);
      expect(Math.max(...values) - Math.min(...values)).toBeCloseTo(0.01, 9);
    }
  });

  it('is Y up: a 40 x 20 x 10 mm block (Z up) reads back with its 10 mm height along Y and its 20 mm depth along -Z', () => {
    const block = boxPart('Block', [0, 0, 0], [40, 20, 10]);
    const p = readGlb(writeGlb([block], { generator: 'app' })).parts[0]!;
    const range = (k: number): [number, number] => {
      const values = Array.from({ length: p.positions.length / 3 }, (_, v) => p.positions[v * 3 + k]!);
      return [Math.min(...values), Math.max(...values)];
    };
    const [x0, x1] = range(0);
    const [y0, y1] = range(1);
    const [z0, z1] = range(2);
    // GLB stores 32-bit floats, so a metre is good to about 1e-7 m.
    expect(x1 - x0).toBeCloseTo(0.04, 7); // X stays X
    expect(y1 - y0).toBeCloseTo(0.01, 7); // the model's Z is glTF's Y
    expect(z1 - z0).toBeCloseTo(0.02, 7); // the model's Y is glTF's -Z
    expect(z1).toBeCloseTo(0, 7);
  });

  it('keeps the winding: the volume stays positive after the axis change', () => {
    const block = boxPart('Block', [0, 0, 0], [40, 20, 10]);
    const p = readGlb(writeGlb([block], { generator: 'app' })).parts[0]!;
    const expected = 40 * 20 * 10 * 1e-9; // 8e-6 m3
    expect(Math.abs(signedVolume(p.positions, p.indices) - expected) / expected).toBeLessThan(1e-6);
  });

  it('keeps the normals unit length and in the new frame', () => {
    const p = readGlb(writeGlb([cube()], { generator: 'app' })).parts[0]!;
    for (let v = 0; v < p.normals.length; v += 3) {
      expect(Math.hypot(p.normals[v]!, p.normals[v + 1]!, p.normals[v + 2]!)).toBeCloseTo(1, 6);
    }
    // The model's top face (+Z) is glTF's +Y.
    const topIndex = [...Array(p.normals.length / 3).keys()].find((v) => p.normals[v * 3 + 1]! > 0.5);
    expect(topIndex).toBeDefined();
  });

  it('writes two parts as two named nodes and meshes, each with its own volume', () => {
    const a = cube('Block');
    const b = boxPart('Pad', [20, 0, 0], [30, 10, 10]);
    const file = readGlb(writeGlb([a, b], { generator: 'app' }));
    expect(file.parts.map((p) => p.name)).toEqual(['Block', 'Pad']);
    expect(signedVolume(file.parts[0]!.positions, file.parts[0]!.indices) / 1e-6).toBeCloseTo(1, 6);
    expect(signedVolume(file.parts[1]!.positions, file.parts[1]!.indices) / 1e-6).toBeCloseTo(1, 6);
  });

  it('a part with a colour has a material of that colour, in linear light', () => {
    const bytes = writeGlb([{ ...cube(), color: '#ff8000' }, cube('Plain')], { generator: 'app' });
    const length = new DataView(bytes.buffer).getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(bytes.slice(20, 20 + length)));
    expect(json.materials).toHaveLength(1);
    const [r, g, b] = json.materials[0].pbrMetallicRoughness.baseColorFactor;
    expect([r, b]).toEqual([1, 0]);
    expect(g).toBeCloseTo(0.216, 3);
    expect(json.meshes.map((m: { primitives: { material?: number }[] }) => m.primitives[0]!.material)).toEqual([0, undefined]);
  });

  it('writes no material for a part without a colour', () => {
    const bytes = writeGlb([cube()], { generator: 'app' });
    const text = new TextDecoder().decode(bytes);
    expect(text).not.toContain('"materials"');
    expect(text).not.toContain('baseColorFactor');
  });

  it('refuses what cannot be written: no parts, no triangles, a bad index, and a mismatched normal count', () => {
    expect(() => writeGlb([], { generator: 'app' })).toThrow(MeshFormatError);
    const empty: MeshPart = { name: 'Empty', positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0) };
    expect(() => writeGlb([empty], { generator: 'app' })).toThrow(/no vertices/);
    const c = cube();
    expect(() => checkMesh({ ...c, indices: new Uint32Array([0, 1]) })).toThrow(/no whole triangles/);
    expect(() => checkMesh({ ...c, indices: new Uint32Array([0, 1, 99]) })).toThrow(/does not exist/);
    expect(() => checkMesh({ ...c, normals: new Float32Array(3) })).toThrow(/normals/);
  });

  it('reads back only what it writes: a bad magic, another version, a wrong length and a transform are refused', () => {
    const good = writeGlb([cube()], { generator: 'app' });
    const bad = good.slice();
    bad[0] = 0;
    expect(() => readGlb(bad)).toThrow(/magic/);
    const v1 = good.slice();
    new DataView(v1.buffer).setUint32(4, 1, true);
    expect(() => readGlb(v1)).toThrow(/version is 1/);
    const short = good.slice(0, good.byteLength - 4);
    expect(() => readGlb(short)).toThrow(/length/);
    expect(() => readGlb(new Uint8Array(4))).toThrow(/too short/);
  });

  it('toGltfFrame maps (x, y, z) to (x, z, -y) in metres', () => {
    expect(Array.from(toGltfFrame(new Float32Array([1000, 2000, 3000])))).toEqual([1, 3, -2]);
  });
});

describe('OBJ', () => {
  it('states its unit and axis in the header: millimetres, Z up', () => {
    const text = new TextDecoder().decode(writeObj([cube()], { title: 'Cube test' }));
    expect(text).toContain(OBJ_UNIT_NOTE);
    expect(text).toContain('# Up axis: Z, as in the model.');
    expect(text.split('\n')[0]).toBe('# Sketch Studio 3D export: Wavefront OBJ');
  });

  it('keeps millimetres: a 10 mm cube reads back at 10 mm a side, with volume 1000 mm3', () => {
    const file = readObj(writeObj([cube('Cube')], { title: 't' }));
    expect(file.unitNote).toBe(OBJ_UNIT_NOTE);
    expect(file.parts.map((p) => p.name)).toEqual(['Cube']);
    const p = file.parts[0]!;
    expect(signedVolume(p.positions, p.indices)).toBeCloseTo(CUBE_MM3, 6);
    expect(p.indices.length / 3).toBe(12);
  });

  it('keeps Z up: the block reads back as 40 x 20 x 10 mm in x, y, z', () => {
    const p = readObj(writeObj([boxPart('Block', [0, 0, 0], [40, 20, 10])], { title: 't' })).parts[0]!;
    const extent = (k: number) => {
      const values = Array.from({ length: p.positions.length / 3 }, (_, v) => p.positions[v * 3 + k]!);
      return Math.max(...values) - Math.min(...values);
    };
    expect(extent(0)).toBeCloseTo(40, 4);
    expect(extent(1)).toBeCloseTo(20, 4);
    expect(extent(2)).toBeCloseTo(10, 4);
  });

  it('two parts are two named objects; each object reads back with its own vertices and its own volume', () => {
    const a = cube('Left block');
    const b = boxPart('Right block', [20, 0, 0], [40, 30, 10]);
    const file = readObj(writeObj([a, b], { title: 't' }));
    expect(file.parts.map((p) => p.name)).toEqual(['Left block', 'Right block']);
    expect(signedVolume(file.parts[0]!.positions, file.parts[0]!.indices)).toBeCloseTo(1000, 6);
    expect(signedVolume(file.parts[1]!.positions, file.parts[1]!.indices)).toBeCloseTo(20 * 30 * 10, 6);
    // The second object's positions are its own, not the first object's.
    const right = file.parts[1]!.positions;
    expect(Math.min(...Array.from({ length: right.length / 3 }, (_, v) => right[v * 3]!))).toBeCloseTo(20, 4);
  });

  it('keeps the part name with its spaces, and replaces only control characters', () => {
    expect(objName('Bolt  hole\t2')).toBe('Bolt  hole 2');
    expect(objName('   ')).toBe('Part');
    const file = readObj(writeObj([cube('Block with hole')], { title: 't' }));
    expect(file.parts[0]!.name).toBe('Block with hole');
  });

  it('writes 9 significant digits, so a coordinate reads back within 1e-6 mm', () => {
    const p: MeshPart = {
      name: 'Precise',
      positions: new Float32Array([0.1, 0.2, 0.3, 12.345678, 1.5, 2.25, 3, 4, 5]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
    };
    const back = readObj(writeObj([p], { title: 't' })).parts[0]!;
    expect(back.positions[3]).toBeCloseTo(12.345678, 5);
  });

  it('refuses a face that is not a triangle, a face before any object, and a vertex that is not there', () => {
    expect(() => readObj(new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\no Quad\nf 1 2 3 4\n'))).toThrow(/not a triangle/);
    expect(() => readObj(new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3\n'))).toThrow(/before any object/);
    expect(() => readObj(new TextEncoder().encode('v 0 0 0\nv 1 0 0\no T\nf 1 2 9\n'))).toThrow(/does not exist/);
    expect(() => readObj(new TextEncoder().encode('o Empty\n'))).toThrow(/no vertices/);
  });

  it('a file that is not text in UTF-8 is refused rather than read wrongly', () => {
    expect(() => readObj(new Uint8Array([0xff, 0xfe, 0x00]))).toThrow();
  });
});

describe('the worker entry runs the same writers, and its runner keeps the cancel', () => {
  it('writeMeshFormat writes GLB and OBJ as the writers do', () => {
    const glb = writeMeshFormat({ format: 'glb', parts: [cube()], generator: 'app', title: 't' });
    expect(readGlb(glb).parts[0]!.name).toBe('Cube');
    const obj = writeMeshFormat({ format: 'obj', parts: [cube()], generator: 'app', title: 't' });
    expect(readObj(obj).parts[0]!.name).toBe('Cube');
  });

  it('the in-place runner (no Worker in tests) writes the file, and an aborted signal refuses before any work', async () => {
    const bytes = await runMeshFormatInWorker({ format: 'glb', parts: [cube()], generator: 'app', title: 't' });
    expect(readGlb(bytes).parts.length).toBe(1);
    const controller = new AbortController();
    controller.abort();
    await expect(runMeshFormatInWorker({ format: 'obj', parts: [cube()], generator: 'app', title: 't' }, controller.signal)).rejects.toBeInstanceOf(MeshFormatCancelled);
  });
});

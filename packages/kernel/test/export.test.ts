/**
 * STL and STEP export on the real kernel (P2-03d). The STL bytes are parsed here, without the kernel's own reader, so
 * the checks are about the file: its triangle count, a closed surface, the bounding box and the volume. STEP is read back
 * through the kernel's importStep and compared with the body it came from. Repeated exports must not grow the kernel.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { OcctKernel } from 'occt-wasm';
import occtModuleFactory from 'occt-wasm/dist/occt-wasm.js';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import type { ShapeToken } from '../src/contract.js';

type V3 = [number, number, number];

/** What a binary STL file says about itself, read straight from its bytes. */
interface StlReading {
  triangles: number;
  volume: number;
  min: V3;
  max: V3;
  /** Undirected edges used by other than exactly two triangles. Zero for a closed surface. */
  badEdges: number;
}

/** Parses binary STL bytes: 80-byte header, a uint32 count, then 50 bytes per triangle (normal, 3 vertices, attribute). */
function readBinaryStl(bytes: Uint8Array): StlReading {
  expect(bytes.byteLength, 'binary STL length is 84 + 50 n').toBeGreaterThanOrEqual(84);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(80, true);
  expect(bytes.byteLength, 'binary STL length matches its triangle count').toBe(84 + 50 * n);
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  const uses = new Map<string, number>();
  // Vertices are compared at 1e-4 mm, which absorbs float32 rounding and nothing a real mesh error would hide.
  const key = (p: V3) => p.map((c) => Math.round(c * 1e4)).join(',');
  for (let t = 0; t < n; t++) {
    const base = 84 + t * 50 + 12;
    const p: V3[] = [0, 1, 2].map((v) => {
      const o = base + v * 12;
      return [view.getFloat32(o, true), view.getFloat32(o + 4, true), view.getFloat32(o + 8, true)];
    });
    for (const q of p) {
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c]!, q[c]!);
        max[c] = Math.max(max[c]!, q[c]!);
      }
    }
    const [a, b, c] = p as [V3, V3, V3];
    // Signed volume of the tetrahedron to the origin: positive for an outward-facing closed surface.
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    const ks = [key(a), key(b), key(c)];
    for (let e = 0; e < 3; e++) {
      const k1 = ks[e]!;
      const k2 = ks[(e + 1) % 3]!;
      const edge = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      uses.set(edge, (uses.get(edge) ?? 0) + 1);
    }
  }
  const badEdges = [...uses.values()].filter((u) => u !== 2).length;
  return { triangles: n, volume, min, max, badEdges };
}

/** The sample-sized part: a 40 x 40 x 10 block with a 10 mm through hole at (20, 20). Hole volume is pi 5^2 10. */
const HOLED_VOLUME = 40 * 40 * 10 - Math.PI * 25 * 10;
// [linear mm, angular rad] for each quality. The angle is what keeps small circles round at Draft.
const DRAFT: [number, number] = [0.23, 0.5];
const NORMAL: [number, number] = [0.058, 0.25];
const FINE: [number, number] = [0.0145, 0.12];

async function holedBlock(s: KernelSession): Promise<ShapeToken> {
  const block = await s.run({ op: 'box', x: 40, y: 40, z: 10 }, []);
  const cyl = await s.run({ op: 'cylinder', radius: 5, height: 20 }, []);
  const moved = await s.run({ op: 'translate', x: 20, y: 20, z: -5 }, [cyl.shape]);
  const holed = await s.run({ op: 'cut' }, [block.shape, moved.shape]);
  return holed.shape;
}

/** A 4 mm radius cylinder, 12 mm tall, with its axis at (104, 4): x 100..108, y 0..8, z 0..12. */
async function smallCylinder(s: KernelSession): Promise<ShapeToken> {
  const cyl = await s.run({ op: 'cylinder', radius: 4, height: 12 }, []);
  return (await s.run({ op: 'translate', x: 104, y: 4, z: 0 }, [cyl.shape])).shape;
}

const CYL_VOLUME = Math.PI * 16 * 12;

let s: KernelSession;
/** A separate occt-wasm instance, used only to read the STEP text back with its names (XCAF), independent of the session. */
let reader: OcctKernel;
beforeAll(async () => {
  s = await KernelSession.create();
  reader = await OcctKernel.init({ createModule: (o: Record<string, unknown>) => occtModuleFactory({ ...o, print: () => undefined, printErr: () => undefined }) });
});
afterAll(() => {
  s.disposeSync();
  reader[Symbol.dispose]();
});

describe('STL of a block with a hole', () => {
  it('Fine writes a closed surface with the block bounds and the volume within 0.5%', async () => {
    const body = await holedBlock(s);
    const r = readBinaryStl(s.exportStlParts([body], ...FINE));
    expect(r.badEdges, 'every edge is shared by exactly two triangles').toBe(0);
    expect(r.min[0]).toBeCloseTo(0, 4);
    expect(r.min[1]).toBeCloseTo(0, 4);
    expect(r.min[2]).toBeCloseTo(0, 4);
    expect(r.max[0]).toBeCloseTo(40, 4);
    expect(r.max[1]).toBeCloseTo(40, 4);
    expect(r.max[2]).toBeCloseTo(10, 4);
    expect(Math.abs(r.volume - HOLED_VOLUME) / HOLED_VOLUME, `volume ${r.volume} against ${HOLED_VOLUME}`).toBeLessThan(0.005);
    expect(r.volume).toBeGreaterThan(0);
  });

  it('a finer deflection writes more triangles: Fine > Normal > Draft', async () => {
    const body = await holedBlock(s);
    const draft = readBinaryStl(s.exportStlParts([body], ...DRAFT)).triangles;
    const normal = readBinaryStl(s.exportStlParts([body], ...NORMAL)).triangles;
    const fine = readBinaryStl(s.exportStlParts([body], ...FINE)).triangles;
    expect(fine).toBeGreaterThan(normal);
    expect(normal).toBeGreaterThan(draft);
  });

  it('the file depends only on the requested deflection, not on earlier meshing of the same body', async () => {
    const fresh = await holedBlock(s);
    const draftFresh = readBinaryStl(s.exportStlParts([fresh], ...DRAFT)).triangles;
    const fineFresh = readBinaryStl(s.exportStlParts([fresh], ...FINE)).triangles;
    // The same kind of body after a fine display mesh, a coarse one, and a Fine export: each file must match the fresh one.
    const body = await holedBlock(s);
    s.tessellate(body, FINE[0], 0.35);
    expect(readBinaryStl(s.exportStlParts([body], ...DRAFT)).triangles).toBe(draftFresh);
    s.exportStlParts([body], ...FINE);
    expect(readBinaryStl(s.exportStlParts([body], ...DRAFT)).triangles).toBe(draftFresh);
    expect(readBinaryStl(s.exportStlParts([body], ...FINE)).triangles).toBe(fineFresh);
    const coarse = await holedBlock(s);
    s.tessellate(coarse, 0.5, 0.35);
    expect(readBinaryStl(s.exportStlParts([coarse], ...FINE)).triangles).toBe(fineFresh);
  });

  it('the single-body STL matches the same body exported through the multi-body call', async () => {
    const body = await holedBlock(s);
    const one = readBinaryStl(s.exportStl(body, ...NORMAL));
    const many = readBinaryStl(s.exportStlParts([body], ...NORMAL));
    expect(many.triangles).toBe(one.triangles);
    expect(many.volume).toBeCloseTo(one.volume, 6);
  });

  it('an angular deflection outside (0, PI) is INVALID_INPUT', async () => {
    const body = await holedBlock(s);
    for (const bad of [0, Math.PI, -1]) {
      let caught: unknown;
      try {
        s.exportStlParts([body], FINE[0], bad);
      } catch (e) {
        caught = e;
      }
      expect(caught, `angle ${bad}`).toBeInstanceOf(KernelError);
      expect((caught as KernelError).code, `angle ${bad}`).toBe('INVALID_INPUT');
    }
  });

  it('a zero, negative or non-finite deflection is INVALID_INPUT', async () => {
    const body = await holedBlock(s);
    for (const bad of [0, -0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      let caught: unknown;
      try {
        s.exportStlParts([body], bad);
      } catch (e) {
        caught = e;
      }
      expect(caught, `deflection ${bad}`).toBeInstanceOf(KernelError);
      expect((caught as KernelError).code, `deflection ${bad}`).toBe('INVALID_INPUT');
      expect((caught as KernelError).feature).toBe('exportStl');
    }
  });
});

describe('STEP of a block with a hole', () => {
  it('is in millimetres, names the product, and re-imports with the same volume, faces and bounds', async () => {
    const body = await holedBlock(s);
    const text = s.exportStepParts([{ token: body, name: 'Block' }], 'Bracket Project');
    expect(text.startsWith('ISO-10303-21')).toBe(true);
    expect(text).toContain('SI_UNIT(.MILLI.,.METRE.)');
    expect(text).toContain("PRODUCT('Bracket Project'");
    const back = s.importStep(text);
    const p = s.properties(back);
    expect(Math.abs(p.volume - HOLED_VOLUME) / HOLED_VOLUME).toBeLessThan(1e-6);
    expect(p.faces).toBe(7);
    expect(p.valid).toBe(true);
    expect(p.bbox.max[0]).toBeCloseTo(40, 4);
    expect(p.bbox.max[2]).toBeCloseTo(10, 4);
  });

  it('an apostrophe in a name is written as an escaped STEP string and still reads back', async () => {
    const body = await holedBlock(s);
    const text = s.exportStepParts([{ token: body, name: "Bob's block" }], "Bob's project");
    expect(text).toContain("'Bob''s project'");
    const back = s.importStep(text);
    expect(s.properties(back).faces).toBe(7);
  });
});

describe('several bodies', () => {
  it('STL keeps both bodies: triangles and volume add up, and the bounds are the union', async () => {
    const block = await holedBlock(s);
    const cyl = await smallCylinder(s);
    const a = readBinaryStl(s.exportStlParts([block], ...FINE));
    const b = readBinaryStl(s.exportStlParts([cyl], ...FINE));
    const both = readBinaryStl(s.exportStlParts([block, cyl], ...FINE));
    expect(both.triangles).toBe(a.triangles + b.triangles);
    expect(Math.abs(both.volume - (a.volume + b.volume)) / (a.volume + b.volume)).toBeLessThan(1e-6);
    expect(Math.abs(both.volume - (HOLED_VOLUME + CYL_VOLUME)) / (HOLED_VOLUME + CYL_VOLUME)).toBeLessThan(0.005);
    expect(both.min[0]).toBeCloseTo(0, 4);
    expect(both.max[0]).toBeCloseTo(108, 4);
    expect(both.max[1]).toBeCloseTo(40, 4);
    expect(both.max[2]).toBeCloseTo(12, 4);
    // Bodies that do not touch: together they still form closed shells.
    expect(both.badEdges).toBe(0);
  });

  it('each name stays with its own body: read back with its names, each part has its own volume', async () => {
    const block = await holedBlock(s);
    const pin = await smallCylinder(s);
    const text = s.exportStepParts(
      [
        { token: pin, name: 'Pin' },
        { token: block, name: 'Block' },
      ],
      'Mapping',
    );
    const doc = reader.importXCAFFromSTEP(text);
    const volumes = new Map<string, number>();
    for (const root of doc.getRoots()) {
      for (const child of doc.getChildren(root)) {
        const part = doc.getReferredLabel(child) ?? child;
        const info = doc.getLabelInfo(part);
        if (info.shapeHandle) {
          volumes.set(info.name, reader.getVolume(info.shapeHandle as never));
          reader.release(info.shapeHandle as never);
        }
      }
    }
    doc[Symbol.dispose]();
    expect(volumes.get('Block')).toBeCloseTo(HOLED_VOLUME, 3);
    expect(volumes.get('Pin')).toBeCloseTo(CYL_VOLUME, 3);
  });

  it('two bodies that touch on a whole face export as their two closed shells, and add up', async () => {
    const left = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const cube = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const right = await s.run({ op: 'translate', x: 10, y: 0, z: 0 }, [cube.shape]);
    const one = readBinaryStl(s.exportStlParts([left.shape], ...FINE));
    expect(one.badEdges).toBe(0);
    const two = readBinaryStl(s.exportStlParts([left.shape, right.shape], ...FINE));
    expect(two.triangles).toBe(2 * one.triangles);
    expect(two.volume).toBeCloseTo(2000, 3);
    expect(two.max[0]).toBeCloseTo(20, 4);
  });

  it('STEP keeps both bodies as two solids, each named, and re-imports with both volumes', async () => {
    const block = await holedBlock(s);
    const cyl = await smallCylinder(s);
    const text = s.exportStepParts(
      [
        { token: block, name: 'Block' },
        { token: cyl, name: 'Pin' },
      ],
      'Two Parts',
    );
    expect(text).toContain("PRODUCT('Two Parts'");
    expect(text).toContain("PRODUCT('Block'");
    expect(text).toContain("PRODUCT('Pin'");
    const back = s.importStep(text);
    const p = s.properties(back);
    expect(s.describe(back).faces.length).toBe(10);
    expect(Math.abs(p.volume - (HOLED_VOLUME + CYL_VOLUME)) / (HOLED_VOLUME + CYL_VOLUME)).toBeLessThan(1e-6);
    expect(p.valid).toBe(true);
  });
});

describe('degenerate input', () => {
  it('no bodies is INVALID_INPUT for both formats, not an empty file', async () => {
    let stl: unknown;
    let step: unknown;
    try {
      s.exportStlParts([], ...FINE);
    } catch (e) {
      stl = e;
    }
    try {
      s.exportStepParts([], 'Empty');
    } catch (e) {
      step = e;
    }
    expect(stl).toBeInstanceOf(KernelError);
    expect((stl as KernelError).code).toBe('INVALID_INPUT');
    expect(step).toBeInstanceOf(KernelError);
    expect((step as KernelError).code).toBe('INVALID_INPUT');
  });

  it('a released token is UNKNOWN_TOKEN, and the session keeps working', async () => {
    const body = await holedBlock(s);
    s.releaseSync(body);
    let caught: unknown;
    try {
      s.exportStlParts([body], ...FINE);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(KernelError);
    expect((caught as KernelError).code).toBe('UNKNOWN_TOKEN');
    const other = await holedBlock(s);
    expect(readBinaryStl(s.exportStlParts([other], ...FINE)).badEdges).toBe(0);
  });

  it('one stale token among good ones fails the whole export, and the good body is still exportable', async () => {
    const good = await holedBlock(s);
    const gone = await holedBlock(s);
    s.releaseSync(gone);
    expect(() => s.exportStlParts([good, gone], ...FINE)).toThrow(KernelError);
    expect(readBinaryStl(s.exportStlParts([good], ...FINE)).badEdges).toBe(0);
  });
});

describe('memory', () => {
  it('repeating both exports keeps the live handles and tokens where they were', async () => {
    const block = await holedBlock(s);
    const cyl = await smallCylinder(s);
    // One round first, so the parked results of the first call are counted in the baseline.
    s.exportStlParts([block, cyl], ...NORMAL);
    s.exportStepParts([{ token: block, name: 'Block' }, { token: cyl, name: 'Pin' }], 'Repeat');
    const base = s.stats();
    for (let i = 0; i < 20; i++) {
      s.exportStlParts([block, cyl], ...NORMAL);
      s.exportStepParts([{ token: block, name: 'Block' }, { token: cyl, name: 'Pin' }], 'Repeat');
      s.exportStlParts([block], ...FINE);
      s.exportStepParts([{ token: block, name: 'Block' }], 'Repeat');
    }
    expect(s.stats()).toEqual(base);
  });
});

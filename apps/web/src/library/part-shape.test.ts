// A part of the user's own on the real kernel: it is measured, turned, written as STEP and used in another program (ADR-034).
import { sha256HexBytes, searchParts, type OwnPart } from '@cad/document';
import { buildProgram, CadWorkbench, withOwnShapes, type Built } from '@cad/engine';
import { createHeadlessEngine, type HeadlessEngine } from '@cad/engine/headless';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { intoOwnAxes, measurePart, screwsFor, seatFace, type PartFace, type Shape, type Sits } from './part-shape';

const files = new Map<string, Uint8Array>();
let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine(async (sha) => files.get(sha));
});
afterAll(() => engine.dispose());

/** Saves the body of a program with the face that looks this way at this height, as the panel does. */
async function save(program: string, sits: Sits, at: { readonly axis: 0 | 1 | 2; readonly sign: 1 | -1; readonly value: number }): Promise<Shape & { readonly sha256: string }> {
  const built = await buildProgram(engine, program);
  expect(built.report.diagnostics).toEqual([]);
  const { client } = engine.kernel;
  const body = [...built.result!.bodies.values()][0]!;
  const mesh = await client.tessellate(body.token, 0.05, 0.2);
  const { faces } = await client.describe(body.token);
  const list = faces.map(({ index, fingerprint: f }): PartFace => ({ index, geom: f.geom, axis: f.axis, radius: f.radius, location: f.location } as PartFace));
  const face = faces.find(({ fingerprint: f }) => f.geom === 'plane' && f.axis && Math.abs(f.axis[at.axis]! - at.sign) < 1e-6 && Math.abs(f.centroid[at.axis]! - at.value) < 1e-3)!;
  const seat = seatFace(mesh, list, face.index, face.fingerprint.axis!);
  const shape = measurePart(mesh, list, seat, sits);
  const { shape: token } = await client.run({ op: 'transform', matrix: intoOwnAxes(seat, sits) }, [body.token]);
  const bytes = new TextEncoder().encode(await client.exportStep(token));
  const sha256 = sha256HexBytes(bytes);
  files.set(sha256, bytes);
  return { ...shape, sha256 };
}
const box = (b: Built, id: string): number[][] => { const x = b.report.bodies.find((o) => o.id === id)!; return [x.min, x.max].map((p) => p.map((v) => Number(v.toFixed(2)) + 0)); };

// A lamp holder away from the origin: a flange of 50 mm with two M4 holes, and a neck of 28 mm that comes through the shade.
const LAMP = `model("Lamp")
s = sketch(on: XY) {
  rim = circle(center: (100, 20), diameter: 50)
  a = circle(center: (120, 20), diameter: 4.5)
  b = circle(center: (80, 20), diameter: 4.5)
}
flange = extrude(s, distance: 5 mm)
n = sketch(on: flange.top) { c = circle(center: (100, 20), diameter: 28) }
neck = extrude(n, distance: 20 mm, join: flange)
`;

describe('a part of the user\'s own', () => {
  it('sits behind a panel: its opening, its screws and its shape come back in every direction', async () => {
    const p = await save(LAMP, 'behind', { axis: 2, sign: 1, value: 5 });
    expect(p.openings).toEqual([{ round: 28.5, at: [0, 0] }]);
    expect(p.screws).toEqual({ size: 'M4', at: expect.arrayContaining([[20, 0], [-20, 0]]) });
    expect(p.solids).toEqual([{ from: -5, to: 20, box: [50, 50], at: [0, 0] }]);
    const lamp = `sha256: "${p.sha256}"`;
    const b = await buildProgram(engine, `model("Shade")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (80, 80))
  o = circle(center: (0, 0), diameter: 28.5)
}
panel = extrude(s, distance: 3 mm)
up = part("Lamp holder E27", at: (0, 0, 0), ${lamp})
side = part("Lamp holder E27", at: (300, 0, 0), facing: -X, turn: 90 deg, ${lamp})
two = part("Lamp holder E27", at: [(0, 300, 0), (0, 400, 0)], facing: Y, ${lamp})
`);
    expect(b.report.diagnostics).toEqual([]);
    expect(box(b, 'up')).toEqual([[-25, -25, -5], [25, 25, 20]]);
    expect(box(b, 'side')).toEqual([[280, -25, -25], [305, 25, 25]]);
    expect(b.report.bodies.find((x) => x.id === 'two')!.solids).toBe(2);
    expect(b.report.bodies.find((x) => x.id === 'up')!.volume).toBeCloseTo(Math.PI * (25 ** 2 * 5 + 14 ** 2 * 20 - 2 * 2.25 ** 2 * 5), 0);
  });

  it('set in from the front, and standing on a face', async () => {
    // A switch: a rim of 24 x 16, 2 mm thick, over a body of 20 x 12.
    const button = `model("Switch")
a = sketch(on: XY) { r = rect(center: (5, 0), size: (20, 12)) }
body = extrude(a, distance: 10 mm)
b = sketch(on: body.top) { r = rect(center: (5, 0), size: (24, 16)) }
rim = extrude(b, distance: 2 mm, join: body)
`;
    const p = await save(button, 'into', { axis: 2, sign: -1, value: 10 });
    expect(p.openings).toEqual([{ box: [20.5, 12.5], at: [0, 0] }]);
    expect(p.solids).toEqual([{ from: -10, to: 2, box: [24, 16], at: [0, 0] }]);
    const board = `model("Board")
s = sketch(on: XZ) {
  r = rect(center: (0, 0), size: (40, 30))
  h = grid(circle(diameter: 2.7), center: (0, 0), count: (2, 2), spacing: (34, 24))
}
pcb = extrude(s, distance: 1.6 mm)
`;
    const first = await buildProgram(engine, board);
    const [low] = box(first, 'pcb');
    const q = await save(board, 'on', { axis: 1, sign: -1, value: low![1]! });
    expect(q.openings).toBeUndefined();
    expect(q.screws?.size).toBe('M2.5');
    expect(q.screws?.at).toHaveLength(4);
    expect(q.solids[0]).toMatchObject({ from: 0, to: 1.6 });
  });

  it('says what is wrong when its shape is missing or is another one', async () => {
    const codes = async (sha: string): Promise<string[]> => (await buildProgram(engine, `model("A")\na = part("Lamp", at: (0, 0, 0), sha256: "${sha}")\n`)).report.diagnostics.map((d) => d.code);
    expect(await codes('ab'.repeat(32))).toContain('BLOB_MISSING');
    files.set('cd'.repeat(32), new TextEncoder().encode('something else'));
    expect(await codes('cd'.repeat(32))).toContain('BLOB_MISMATCH');
  });

  it('is found by the assistant, which need not copy its hash', async () => {
    const sha = 'ef'.repeat(32);
    const own: OwnPart[] = [{ id: '1', label: 'Lamp holder E27', words: 'bulb socket', sits: 'behind', solids: [{ from: -5, to: 20, box: [50, 50] }], openings: [{ round: 28.5 }], file: { sha256: sha } }];
    expect(searchParts('bulb', own)[0]?.call).toBe(`part("Lamp holder E27", sha256: "${sha}")`);
    expect(withOwnShapes('a = part("Lamp holder E27", at: (0, 0, 0))\nb = 1', own)).toBe(`a = part("Lamp holder E27", sha256: "${sha}", at: (0, 0, 0))\nb = 1`);
    const done = `a = part("Lamp holder E27", at: (0, 0, 0), sha256: "${sha}")`;
    expect(withOwnShapes(done, own)).toBe(done);
    const bench = new CadWorkbench({ build: async () => { throw new Error('not here'); }, source: () => '', ownParts: () => own });
    const said = (await bench.run('find_part', { name: 'lamp holder' }, false)).content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    expect(said).toContain("The person's own part");
    expect(said).toContain('28.5');
  });

  it('finds screw holes that start in a recess, behind a countersink or in a counterbore, and not one behind a wall', async () => {
    const plate = (more: string): string => `model("Plate")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (60, 20)) }
plate = extrude(s, distance: 6 mm)
h = sketch(on: plate.top) {
  a = point((-20, 0))
  b = point((20, 0))
}
${more}`;
    const top = { axis: 2, sign: 1, value: 6 } as const;
    const recess = plate(`r = sketch(on: plate.top) {
  a = circle(center: (-20, 0), diameter: 5)
  b = circle(center: (20, 0), diameter: 5)
}
low = extrude(r, distance: 0.3 mm, cut: plate)
holes = hole(h, diameter: 2.4 mm, through: true, body: plate)`);
    expect((await save(recess, 'behind', top)).screws).toEqual({ size: 'M2', at: [[-20, 0], [20, 0]] });
    const sunk = plate('holes = hole(h, diameter: 4.5 mm, through: true, body: plate, countersink: (8.4 mm, 90 deg))');
    expect((await save(sunk, 'behind', top)).screws).toEqual({ size: 'M4', at: [[-20, 0], [20, 0]] });
    const bored = plate('holes = hole(h, diameter: 3.4 mm, through: true, body: plate, counterbore: (5.5 mm, 2 mm))');
    expect((await save(bored, 'behind', top)).screws).toEqual({ size: 'M3', at: [[-20, 0], [20, 0]] });
    // From the other side these do not come through: 1 mm of the plate is left.
    const blind = plate('holes = hole(h, diameter: 3.4 mm, depth: 5 mm, body: plate)');
    expect((await save(blind, 'behind', { axis: 2, sign: -1, value: 0 })).screws).toBeUndefined();
  });

  it('takes the screw that most of the holes are for', () => {
    expect(screwsFor([{ at: [0, 0], across: 3.4 }, { at: [10, 0], across: 3.4 }, { at: [5, 5], across: 10 }])).toEqual({ size: 'M3', at: [[0, 0], [10, 0]] });
    expect(screwsFor([{ at: [0, 0], across: 10 }])).toBeUndefined();
  });
});

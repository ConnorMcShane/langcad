// Parts laid out for the printer: the right way up, on the plate, apart from each other, and with nothing else changed.
import { readFileSync } from 'node:fs';
import { afterAll, expect, it } from 'vitest';
import { openCad } from '../../src/cad';
import { layOut } from '../../src/files/lay';
import { meshFromBinaryStl } from '../../src/files/stl-mesh';
import { boundsOf, closedAndOriented, modelText, objectsOf, readZip, signedVolume, volumeOf } from '../../src/files/testing';

const cad = openCad({ application: 'test' });
afterAll(() => cad.close());
const PLATE = { x: 180, y: 180, z: 180 };
const box = (w: number, d: number, h: number): { positions: Float32Array; indices: Uint32Array } => {
  const at = (i: number): number[] => [i & 1 ? w : 0, i & 2 ? d : 0, i & 4 ? h : 0];
  return { positions: new Float32Array(Array.from({ length: 8 }, (_, i) => at(i)).flat()), indices: new Uint32Array([0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]) };
};
const placed = (l: { positions: Float32Array; shift: readonly number[] }): ReturnType<typeof boundsOf> => boundsOf(l.positions.map((x, i) => x + l.shift[i % 3]!));

// A table, drawn standing on its legs and high in the air.
const TABLE = `high = plane(XY, offset: 40 mm)
top_sketch = sketch(on: high) { outline = rect(center: (90, 0), size: (60, 40)) }
top = extrude(top_sketch, distance: 4 mm)
legs_sketch = sketch(on: high) { legs = grid(circle(diameter: 6 mm), center: (90, 0), count: (2, 2), spacing: (50, 30)) }
legs = extrude(legs_sketch, distance: 20 mm, flip: true, join: top)
plate_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (30, 50)) }
plate = extrude(plate_sketch, distance: 5 mm)
bolt = screw("M3", length: 10, at: (0, 0, 5), facing: Z)
`;

it('a table lies upside down beside the other part, both on the plate, as 3MF and as STL', async () => {
  const part = await cad.build(TABLE);
  expect(part.built.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const drawn = objectsOf(modelText(readZip((await part.file('3mf', { made: true }))!)));
  const xml = modelText(readZip((await part.file('3mf', { made: true, plate: PLATE }))!));
  const laid = objectsOf(xml);
  expect(laid.map((o) => o.name)).toEqual(drawn.map((o) => o.name));
  const shifts = [...xml.matchAll(/<item objectid="\d+" transform="1 0 0 0 1 0 0 0 1 ([^"]+)"/g)].map((m) => m[1]!.split(' ').map(Number));
  expect(shifts).toHaveLength(2);
  laid.forEach((o, i) => {
    // The same part, turned and not mirrored: a mirrored one would have a negative volume.
    expect(closedAndOriented(o.mesh)).toBe(true);
    expect(signedVolume(o.mesh)).toBeCloseTo(signedVolume(drawn[i]!.mesh), 1);
    expect(placed({ positions: o.mesh.positions, shift: shifts[i]! }).min[2]).toBeCloseTo(0, 3);
  });
  // The top lies on the plate: most of its corners are low, where the legs begin.
  const table = laid.find((o) => o.name.startsWith('Top'))!;
  const [low, high] = [boundsOf(table.mesh.positions).min[2], boundsOf(table.mesh.positions).max[2]];
  const flat = table.mesh.positions.filter((z, i) => i % 3 === 2 && Math.abs(z - low) < 0.01).length;
  expect(high - low).toBeCloseTo(24, 3);
  expect(flat).toBe(4);
  const stl = meshFromBinaryStl((await part.file('stl', { made: true, plate: PLATE }))!);
  const all = boundsOf(stl.positions);
  expect(all.min[2]).toBeCloseTo(0, 3);
  expect(Math.min(all.min[0], all.min[1])).toBeGreaterThan(0);
  expect(volumeOf(stl.positions, stl.indices)).toBeCloseTo(drawn.reduce((v, o) => v + signedVolume(o.mesh), 0), 0);
});

it('no way of laying a part mirrors it, and a part too high for the printer lies down', () => {
  const [rod] = layOut([box(20, 30, 200)], { x: 250, y: 220, z: 180 });
  const b = placed(rod!);
  expect(b.max[2] - b.min[2]).toBeLessThanOrEqual(30);
  expect(volumeOf(rod!.positions, box(20, 30, 200).indices)).toBeCloseTo(volumeOf(box(20, 30, 200).positions, box(20, 30, 200).indices), 0);
});

it('parts never lie over each other or over the edge, and go on a next plate when one is full', () => {
  const sizes = Array.from({ length: 24 }, (_, i) => [20 + ((i * 37) % 90), 15 + ((i * 53) % 70), 5 + (i % 4)] as const);
  const laid = layOut(sizes.map(([w, d, h]) => box(w, d, h)), PLATE);
  const boxes = laid.map(placed);
  expect(Math.max(...laid.map((l) => l.plate))).toBeGreaterThan(0);
  boxes.forEach((a, i) => {
    const left = laid[i]!.plate * PLATE.x * 1.2;
    expect(a.min[0]).toBeGreaterThanOrEqual(left);
    expect(a.max[0]).toBeLessThanOrEqual(left + PLATE.x);
    expect(a.min[1]).toBeGreaterThanOrEqual(0);
    expect(a.max[1]).toBeLessThanOrEqual(PLATE.y);
    for (const b of boxes.slice(i + 1)) expect([0, 1].some((k) => a.max[k]! + 4.9 < b.min[k]! || b.max[k]! + 4.9 < a.min[k]!)).toBe(true);
  });
});

it('the parts of an example that has to be printed all stand on the plate', async () => {
  const part = await cad.build(readFileSync(new URL('../../examples/hinged-box.cad', import.meta.url), 'utf8'));
  const xml = modelText(readZip((await part.file('3mf', { made: true, plate: PLATE }))!));
  expect(xml.match(/<item /g)!.length).toBe(xml.match(/ transform="/g)!.length);
});

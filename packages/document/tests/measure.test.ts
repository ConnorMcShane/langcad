// Measure (P5-03): values and pair relations, by hand. Block 60 x 40 x 10 (x -30..30, y -20..20, z 0..10) with holes of
// diameter 12 at (15, 0) and (-15, 0), so each hole axis is 30 from the other and 15 from the x = 30 side.
import { describe, expect, it } from 'vitest';
import { describeItem, relate, type RawMeasure } from '../src/measure/measure';

const close = (a: number | undefined, b: number, tol = 1e-9) => expect(Math.abs((a ?? Number.NaN) - b)).toBeLessThanOrEqual(tol);
const topFace: RawMeasure = { kind: 'face', area: 2400 - 36 * Math.PI, surface: { kind: 'plane', axis: [0, 0, 1], location: [0, 0, 10] }, centre: [0, 0, 10], normal: [0, 0, 1] };
const bottomFace: RawMeasure = { kind: 'face', area: 2400, surface: { kind: 'plane', axis: [0, 0, -1], location: [0, 0, 0] }, centre: [0, 0, 0], normal: [0, 0, -1] };
const sideFace: RawMeasure = { kind: 'face', area: 400, surface: { kind: 'plane', axis: [1, 0, 0], location: [30, 0, 5] }, centre: [30, 0, 5], normal: [1, 0, 0] };
const frontFace: RawMeasure = { kind: 'face', area: 600, surface: { kind: 'plane', axis: [0, -1, 0], location: [0, -20, 5] }, centre: [0, -20, 5], normal: [0, -1, 0] };
const hole = (x: number): RawMeasure => ({ kind: 'face', area: 120 * Math.PI, surface: { kind: 'cylinder', radius: 6, axis: [0, 0, 1], location: [x, 0, 0] }, centre: [x, 0, 5], normal: [1, 0, 0] });
const holeEdge = (x: number): RawMeasure => ({ kind: 'edge', length: 12 * Math.PI, curve: { kind: 'circle', radius: 6, axis: [0, 0, 1], location: [x, 0, 10] }, midpoint: [x + 6, 0, 10] });
const topEdge: RawMeasure = { kind: 'edge', length: 60, curve: { kind: 'line', axis: [1, 0, 0], location: [-30, 20, 10] }, midpoint: [0, 20, 10] };
const frontEdge: RawMeasure = { kind: 'edge', length: 40, curve: { kind: 'line', axis: [0, 1, 0], location: [30, -20, 10] }, midpoint: [30, 0, 10] };
const corner: RawMeasure = { kind: 'vertex', point: [30, 20, 10] };

const value = (r: ReturnType<typeof relate>, label: string) => r.readouts.find((x) => x.label === label)?.value;
const drawn = (r: ReturnType<typeof relate>) => r.readouts.find((x) => x.drawn)?.label;
const backFace: RawMeasure = { kind: 'face', area: 600, surface: { kind: 'plane', axis: [0, 1, 0], location: [0, 20, 5] }, centre: [0, 20, 5], normal: [0, 1, 0] };
const sideBack: RawMeasure = { kind: 'face', area: 400, surface: { kind: 'plane', axis: [-1, 0, 0], location: [-30, 0, 5] }, centre: [-30, 0, 5], normal: [-1, 0, 0] };

describe('values of one pick', () => {
  it('an edge is its length; a circle edge also has radius 6 and diameter 12', () => {
    expect(describeItem(topEdge).map((r) => [r.label, r.value])).toEqual([['Length', 60]]);
    const c = describeItem(holeEdge(15));
    close(c.find((r) => r.label === 'Length')?.value, 12 * Math.PI);
    expect(c.find((r) => r.label === 'Radius')?.value).toBe(6);
    expect(c.find((r) => r.label === 'Diameter')?.value).toBe(12);
  });

  it('the top face is 2400 - 36 pi mm2; the hole wall has radius 6 and diameter 12', () => {
    close(describeItem(topFace).find((r) => r.label === 'Area')?.value, 2400 - 36 * Math.PI);
    expect(describeItem(hole(15)).find((r) => r.label === 'Diameter')?.value).toBe(12);
  });

  it('a vertex is its position', () => {
    expect(describeItem(corner).map((r) => r.value)).toEqual([30, 20, 10]);
  });
});

describe('two picks', () => {
  it('the shortest distance is the kernel value; it is always shown for two picks', () => {
    expect(value(relate(topFace, sideFace, 7), 'Shortest distance')).toBe(7);
    expect(value(relate(topFace, sideFace, null), 'Shortest distance')).toBeUndefined();
  });

  it('opposite faces that overlap: the faces are 40 mm apart (front to back), 10 mm (top to bottom), 60 mm (the sides)', () => {
    expect(value(relate(frontFace, backFace, 40), 'Between parallel faces')).toBe(40);
    expect(value(relate(bottomFace, topFace, 10), 'Between parallel faces')).toBe(10);
    expect(value(relate(sideFace, sideBack, 60), 'Between parallel faces')).toBe(60);
  });

  it('a step: two parallel faces that do not overlap, 5 mm apart in z, show 5 mm drawn from the centre of one to the other plane', () => {
    // Top of the block (z 10, x -30..30) and the top of a block beside it (z 15, x 40..50): the planes are 5 apart, the
    // faces are 10 apart in x, so the shortest distance is sqrt(10^2 + 5^2) = sqrt(125).
    const step: RawMeasure = { kind: 'face', area: 100, surface: { kind: 'plane', axis: [0, 0, 1], location: [45, 0, 15] }, centre: [45, 0, 15], normal: [0, 0, 1] };
    const r = relate(topFace, step, Math.sqrt(125));
    expect(value(r, 'Between parallel faces')).toBe(5);
    expect(value(r, 'Shortest distance')).toBeCloseTo(Math.sqrt(125), 9);
    expect(drawn(r)).toBe('Between parallel faces');
    expect(r.segment).toEqual([[0, 0, 10], [0, 0, 15]]);
  });

  it('front and back faces 40 mm apart: 40 drawn, from the centre of the front face to the back plane', () => {
    const r = relate(frontFace, backFace, 40);
    expect(value(r, 'Between parallel faces')).toBe(40);
    expect(drawn(r)).toBe('Between parallel faces');
    expect(r.segment).toEqual([[0, -20, 5], [0, 20, 5]]);
  });

  it('a straight edge parallel to a face: its distance from the face plane is drawn ("Edge to face plane")', () => {
    const r = relate(frontEdge, topFace, 0);
    expect(value(r, 'Edge to face plane')).toBe(0);
    const above: RawMeasure = { kind: 'edge', length: 60, curve: { kind: 'line', axis: [1, 0, 0], location: [-30, 0, 20] }, midpoint: [0, 0, 20] };
    const r2 = relate(above, topFace, 10);
    expect(value(r2, 'Edge to face plane')).toBe(10);
    expect(drawn(r2)).toBe('Edge to face plane');
    expect(r2.segment).toEqual([[0, 0, 20], [0, 0, 10]]);
  });

  it('two parallel straight edges: their distance is drawn ("Between parallel edges")', () => {
    const e1: RawMeasure = { kind: 'edge', length: 60, curve: { kind: 'line', axis: [1, 0, 0], location: [-30, -20, 10] }, midpoint: [0, -20, 10] };
    const e2: RawMeasure = { kind: 'edge', length: 60, curve: { kind: 'line', axis: [1, 0, 0], location: [-30, 20, 10] }, midpoint: [0, 20, 10] };
    const r = relate(e1, e2, 40);
    expect(value(r, 'Between parallel edges')).toBe(40);
    expect(drawn(r)).toBe('Between parallel edges');
  });

  it('two straight edges on one line: no "Between parallel edges" row (same line, not parallel ones)', () => {
    const left: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [1, 0, 0], location: [0, 0, 0] }, midpoint: [5, 0, 0] };
    const right: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [1, 0, 0], location: [20, 0, 0] }, midpoint: [25, 0, 0] };
    expect(relate(left, right, 10).readouts.map((x) => x.label)).toEqual(['Shortest distance']);
  });

  it('two faces at right angles are 90 degrees apart: one row, "Angle"', () => {
    const r = relate(topFace, sideFace, 0);
    expect(value(r, 'Angle')).toBeCloseTo(90, 9);
    expect(value(r, 'Acute angle')).toBeUndefined();
  });

  it('neighbouring faces of a regular hexagon (normals 60 degrees apart): the acute 60 and the other 120', () => {
    const n60: RawMeasure = { kind: 'face', area: 1, surface: { kind: 'plane', axis: [Math.cos(Math.PI / 3), Math.sin(Math.PI / 3), 0], location: [0, 0, 0] }, centre: [0, 0, 0], normal: [Math.cos(Math.PI / 3), Math.sin(Math.PI / 3), 0] };
    const r = relate(sideFace, n60, 0);
    expect(value(r, 'Acute angle')).toBeCloseTo(60, 9);
    expect(value(r, 'Obtuse angle')).toBeCloseTo(120, 9);
  });

  it('the hole wall to the side face x = 30: 9 mm shortest (from the wall), and 15 mm from the axis, which is drawn', () => {
    const r = relate(hole(15), sideFace, 9);
    expect(value(r, 'Shortest distance')).toBe(9);
    expect(value(r, 'Axis to face')).toBe(15);
    expect(drawn(r)).toBe('Axis to face');
    expect(r.segment?.[0]).toEqual([15, 0, 0]);
  });

  it('the two hole walls 30 mm between axes: 18 mm shortest, and 30 mm between the axes, which is drawn', () => {
    const r = relate(hole(15), hole(-15), 18);
    expect(value(r, 'Shortest distance')).toBe(18);
    expect(value(r, 'Between axes')).toBeCloseTo(30, 9);
    expect(drawn(r)).toBe('Between axes');
  });

  it('a vertex beside the end of a straight edge: no distance to the extension is shown, only the shortest distance', () => {
    const beside: RawMeasure = { kind: 'vertex', point: [40, -5, 10] };
    const edge: RawMeasure = { kind: 'edge', length: 60, curve: { kind: 'line', axis: [1, 0, 0], location: [-30, -20, 10] }, midpoint: [0, -20, 10] };
    const r = relate(beside, edge, Math.sqrt(325));
    expect(value(r, 'Shortest distance')).toBeCloseTo(Math.sqrt(325), 9);
    expect(r.readouts.map((x) => x.label)).toEqual(['Shortest distance']);
    expect(r.segment).toBeUndefined();
  });

  it('two straight edges on one line with a gap: no distance is shown for the extension (their shortest is the gap)', () => {
    const left: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [1, 0, 0], location: [0, 0, 0] }, midpoint: [5, 0, 0] };
    const right: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [1, 0, 0], location: [20, 0, 0] }, midpoint: [25, 0, 0] };
    const r = relate(left, right, 10);
    expect(value(r, 'Shortest distance')).toBe(10);
    expect(r.readouts.map((x) => x.label)).toEqual(['Shortest distance']);
  });

  it('two straight edges at a right angle: 90 degrees, one row', () => {
    const r = relate(topEdge, frontEdge, 0);
    expect(value(r, 'Angle')).toBeCloseTo(90, 9);
    expect(r.readouts.map((x) => x.label)).toEqual(['Shortest distance', 'Angle']);
  });

  it('a face and an edge that is parallel to it: a straight edge has no distance of its own', () => {
    expect(value(relate(topEdge, bottomFace, 10), 'Axis to face')).toBeUndefined();
    expect(value(relate(topEdge, bottomFace, 10), 'Shortest distance')).toBe(10);
  });

  it('a straight edge 45 degrees to a face: the angle is 45', () => {
    const slanted: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [1, 0, 1], location: [0, 0, 0] }, midpoint: [0, 0, 0] };
    expect(value(relate(slanted, topFace, 0), 'Angle')).toBeCloseTo(45, 9);
  });

  it('two points: the segment between them is drawn with the shortest distance', () => {
    const r = relate(corner, { kind: 'vertex', point: [0, 0, 10] }, Math.hypot(30, 20));
    expect(value(r, 'Shortest distance')).toBeCloseTo(Math.hypot(30, 20), 9);
    expect(drawn(r)).toBe('Shortest distance');
    expect(r.segment).toEqual([[30, 20, 10], [0, 0, 10]]);
  });

  it('a point and a plane: the shortest distance, and no extra value', () => {
    expect(relate(corner, bottomFace, 10).readouts.map((x) => x.label)).toEqual(['Shortest distance']);
  });

  it('two skew straight lines: the angle only (their extensions give no distance to show)', () => {
    const a: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [1, 0, 0], location: [0, 0, 0] }, midpoint: [5, 0, 0] };
    const b: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [0, 1, 0], location: [0, 0, 5] }, midpoint: [0, 5, 5] };
    const r = relate(a, b, 5);
    expect(value(r, 'Shortest distance')).toBe(5);
    expect(value(r, 'Angle')).toBeCloseTo(90, 9);
    expect(drawn(r)).toBeUndefined();
  });

  it('a free-form face: only the shortest distance, no angle and nothing drawn', () => {
    const blob: RawMeasure = { kind: 'face', area: 1, surface: { kind: 'bspline' }, centre: [0, 0, 0], normal: [0, 0, 1] };
    const r = relate(blob, topFace, 3);
    expect(r.readouts.map((x) => x.label)).toEqual(['Shortest distance']);
  });
});

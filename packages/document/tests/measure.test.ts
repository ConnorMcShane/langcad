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

const value = (r: ReturnType<typeof relate>, label: string) => r?.readouts.find((x) => x.label === label)?.value;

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
  it('opposite faces: front to back 40 mm, top to bottom 10 mm, the two sides 60 mm', () => {
    const r = relate(frontFace, { ...frontFace, centre: [0, 20, 5], surface: { kind: 'plane', axis: [0, 1, 0], location: [0, 20, 5] }, normal: [0, 1, 0] });
    expect(value(r, 'Distance between faces')).toBe(40);
    expect(relate(bottomFace, topFace)?.readouts[0]?.value).toBe(10);
    expect(value(relate(sideFace, { ...sideFace, centre: [-30, 0, 5], surface: { kind: 'plane', axis: [-1, 0, 0], location: [-30, 0, 5] }, normal: [-1, 0, 0] }), 'Distance between faces')).toBe(60);
  });

  it('two faces at right angles are 90 degrees apart', () => {
    expect(value(relate(topFace, sideFace), 'Angle')).toBeCloseTo(90, 9);
  });

  it('the hole axis is 15 mm from the x = 30 side face, and parallel to it', () => {
    expect(value(relate(hole(15), sideFace), 'Distance')).toBe(15);
  });

  it('the two hole axes are 30 mm apart', () => {
    expect(value(relate(hole(15), hole(-15)), 'Distance between axes')).toBeCloseTo(30, 9);
  });

  it('two straight edges at a right angle: 90 degrees, and no distance (they meet)', () => {
    const r = relate(topEdge, frontEdge);
    expect(value(r, 'Angle')).toBeCloseTo(90, 9);
    expect(value(r, 'Distance')).toBeUndefined();
  });

  it('a face and an edge that is parallel to it: the edge is its distance from the face', () => {
    expect(value(relate(topEdge, bottomFace), 'Distance')).toBe(10);
    expect(value(relate(frontEdge, topFace), 'Distance')).toBe(0);
  });

  it('a straight edge 45 degrees to a face: the angle is 45', () => {
    const slanted: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [1, 0, 1], location: [0, 0, 0] }, midpoint: [0, 0, 0] };
    expect(value(relate(slanted, topFace), 'Angle')).toBeCloseTo(45, 9);
  });

  it('two points: the straight distance, and the segment drawn between them', () => {
    const r = relate(corner, { kind: 'vertex', point: [0, 0, 10] });
    expect(value(r, 'Distance')).toBeCloseTo(Math.hypot(30, 20), 9);
    expect(r?.segment).toEqual([[30, 20, 10], [0, 0, 10]]);
  });

  it('a point and a plane: the distance is the perpendicular', () => {
    expect(value(relate(corner, bottomFace), 'Distance')).toBe(10);
  });

  it('two skew straight lines: the common perpendicular, 5 mm apart in z', () => {
    const a: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [1, 0, 0], location: [0, 0, 0] }, midpoint: [5, 0, 0] };
    const b: RawMeasure = { kind: 'edge', length: 10, curve: { kind: 'line', axis: [0, 1, 0], location: [0, 0, 5] }, midpoint: [0, 5, 5] };
    const r = relate(a, b);
    expect(value(r, 'Distance')).toBeCloseTo(5, 9);
    expect(value(r, 'Angle')).toBeCloseTo(90, 9);
  });

  it('a free-form face has no distance or angle to show', () => {
    const blob: RawMeasure = { kind: 'face', area: 1, surface: { kind: 'bspline' }, centre: [0, 0, 0], normal: [0, 0, 1] };
    expect(relate(blob, topFace)).toBeNull();
  });
});

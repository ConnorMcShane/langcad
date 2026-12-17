// P3-03c: a dimension follows its label. When the user drags a label far away, the dimension line (or the leader to the
// measured geometry) moves with it, and extension lines run from the measured points to the dimension line. With no dragged
// label the default lines are drawn unchanged.
import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { dimensionGraphics, type DimensionGraphic } from '../geometry/dimensions';
import type { SketchConstraint, SketchConstraintKind, SketchEntity } from '../model/types';

// The 60 x 40 plate: x from -30 to 30, y from -20 to 20.
const plate: SketchEntity[] = [
  { id: 'a', kind: 'point', x: -30, y: -20 },
  { id: 'b', kind: 'point', x: 30, y: -20 },
  { id: 'c', kind: 'point', x: 30, y: 20 },
  { id: 'd', kind: 'point', x: -30, y: 20 },
  { id: 'bottom', kind: 'line', start: 'a', end: 'b' },
  { id: 'right', kind: 'line', start: 'b', end: 'c' },
  { id: 'top', kind: 'line', start: 'c', end: 'd' },
  { id: 'left', kind: 'line', start: 'd', end: 'a' },
  { id: 'k', kind: 'circle', center: 'o', radius: 8 },
  { id: 'o', kind: 'point', x: 0, y: 0 },
];

const val = { expr: '60 mm' };
const sel = (entity: string) => ({ entity, point: 'self' as const });

function graphic(constraint: SketchConstraintKind, offset?: { dx: number; dy: number }): DimensionGraphic {
  const k: SketchConstraint = { id: 'k1', enabled: true, constraint, ...(offset ? { labelOffset: offset } : {}) } as SketchConstraint;
  const g = dimensionGraphics(resolveSketch(plate), [k])[0];
  if (!g) throw new Error('no dimension graphic');
  return g;
}

const near = (p: { x: number; y: number }, q: { x: number; y: number }, tol = 1e-6): boolean => Math.hypot(p.x - q.x, p.y - q.y) < tol;

describe('P3-03c: a dimension follows its dragged label', () => {
  it('a width below the plate: with no dragged label the default dimension line is drawn 8 mm below the side', () => {
    const g = graphic({ kind: 'distance', a: sel('a'), b: sel('b'), value: val });
    expect(g.lines[2]![0]!.y).toBeCloseTo(-28, 6);
    expect(g.lines[2]![1]!.y).toBeCloseTo(-28, 6);
    expect(g.lines).toHaveLength(3);
  });

  it('a width whose label is dragged 40 mm further down: the dimension line moves to the label, and extension lines reach it', () => {
    const g = graphic({ kind: 'distance', a: sel('a'), b: sel('b'), value: val }, { dx: 0, dy: -40 });
    const dim = g.lines[2]!;
    // The dimension line sits 1.5 mm above the label's centre, the gap the default layout uses.
    expect(dim[0]!.y).toBeCloseTo(g.label.y + 1.5, 6);
    expect(dim[1]!.y).toBeCloseTo(g.label.y + 1.5, 6);
    // Each extension line starts at its measured point and overshoots the dimension line by 2 mm.
    const [ext1, ext2] = [g.lines[0]!, g.lines[1]!];
    expect(near(ext1[0]!, { x: -30, y: -20 })).toBe(true);
    expect(near(ext2[0]!, { x: 30, y: -20 })).toBe(true);
    expect(ext1[1]!.y).toBeCloseTo(dim[0]!.y - 2, 6);
    expect(ext2[1]!.y).toBeCloseTo(dim[1]!.y - 2, 6);
  });

  it('a width dragged up into the plate: the dimension line crosses it with the label, not left outside', () => {
    const g = graphic({ kind: 'distance', a: sel('a'), b: sel('b'), value: val }, { dx: 0, dy: 40 });
    expect(g.lines[2]![0]!.y).toBeCloseTo(g.label.y + 1.5, 6);
    expect(g.lines[2]![0]!.y).toBeGreaterThan(-20);
  });

  it('a horizontal distance dragged sideways: its dimension line stays 1.5 mm from the label, on the label\'s side', () => {
    const g = graphic({ kind: 'horizontalDistance', a: sel('a'), b: sel('c'), value: { expr: '60 mm' } }, { dx: 30, dy: -30 });
    expect(Math.abs(g.lines[2]![0]!.y - g.label.y)).toBeCloseTo(1.5, 6);
    expect(g.lines[2]![0]!.y).toBeCloseTo(g.lines[2]![1]!.y, 9);
  });

  it('a vertical distance dragged away: its dimension line moves to the label\'s x', () => {
    const g = graphic({ kind: 'verticalDistance', a: sel('a'), b: sel('d'), value: { expr: '40 mm' } }, { dx: -40, dy: 0 });
    expect(Math.abs(g.lines[2]![0]!.x - g.label.x)).toBeCloseTo(1.5, 6);
    expect(g.lines[2]![0]!.x).toBeCloseTo(g.lines[2]![1]!.x, 9);
  });

  it('a point-to-line distance dragged far away: a leader runs from the middle of the measured segment to the label', () => {
    const g = graphic({ kind: 'distanceToLine', a: sel('a'), line: 'top', value: val }, { dx: 40, dy: 40 });
    const measured = g.lines[0]!;
    const leader = g.lines[1]!;
    expect(measured).toHaveLength(2);
    expect(leader[1]!.x).toBeCloseTo(g.label.x, 6);
    expect(leader[1]!.y).toBeCloseTo(g.label.y, 6);
    expect(near(leader[0]!, { x: (measured[0]!.x + measured[1]!.x) / 2, y: (measured[0]!.y + measured[1]!.y) / 2 })).toBe(true);
  });

  it('a radius dragged far away: a leader runs from the arc point of the radius to the label', () => {
    const g = graphic({ kind: 'radius', entity: 'k', value: { expr: '8 mm' } }, { dx: 30, dy: 30 });
    const radiusLine = g.lines[0]!;
    const leader = g.lines[1]!;
    expect(near(radiusLine[0]!, { x: 0, y: 0 })).toBe(true);
    expect(near(leader[0]!, radiusLine[1]!)).toBe(true);
    expect(near(leader[1]!, g.label)).toBe(true);
  });

  it('a diameter dragged far away: the leader starts at the end of the diameter nearer the label', () => {
    const g = graphic({ kind: 'diameter', entity: 'k', value: { expr: '16 mm' } }, { dx: 60, dy: 0 });
    const diameter = g.lines[0]!;
    const leader = g.lines[1]!;
    const nearer = Math.hypot(diameter[0]!.x - g.label.x, diameter[0]!.y - g.label.y) <= Math.hypot(diameter[1]!.x - g.label.x, diameter[1]!.y - g.label.y)
      ? diameter[0]!
      : diameter[1]!;
    expect(near(leader[0]!, nearer)).toBe(true);
    expect(near(leader[1]!, g.label)).toBe(true);
  });

  it('a label that has not been dragged draws the same lines as before the label moved (no leader is added)', () => {
    expect(graphic({ kind: 'radius', entity: 'k', value: { expr: '8 mm' } }).lines).toHaveLength(1);
    expect(graphic({ kind: 'distanceToLine', a: sel('a'), line: 'top', value: val }).lines).toHaveLength(1);
  });
});

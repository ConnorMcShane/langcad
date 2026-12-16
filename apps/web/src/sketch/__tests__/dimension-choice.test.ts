import { describe, expect, it } from 'vitest';
import {
  PARALLEL_TOLERANCE_DEG,
  chooseAngle,
  chooseDimension,
  chooseLineLength,
  chooseTwoPoints,
  constraintKindOf,
  graphicKindOf,
  placementFor,
  type DimensionTarget,
  type LineTarget,
  type PointTarget,
} from '../tools/dimension-choice';

const pt = (entity: string, x: number, y: number): PointTarget => ({ kind: 'point', ref: { entity, point: 'self' }, at: { x, y } });

function line(id: string, a: { x: number; y: number }, b: { x: number; y: number }): LineTarget {
  return {
    kind: 'line',
    id,
    start: { kind: 'point', ref: { entity: id, point: 'start' }, at: a },
    end: { kind: 'point', ref: { entity: id, point: 'end' }, at: b },
  };
}

describe('placementFor: where the pointer sits decides the direction', () => {
  const a = { x: 0, y: 0 };
  const b = { x: 60, y: 20 };
  it('above or below the span, within its x range, measures horizontally', () => {
    expect(placementFor(a, b, { x: 30, y: 40 })).toBe('horizontal');
    expect(placementFor(a, b, { x: 30, y: -10 })).toBe('horizontal');
  });
  it('beside the span, within its y range, measures vertically', () => {
    expect(placementFor(a, b, { x: -12, y: 10 })).toBe('vertical');
    expect(placementFor(a, b, { x: 75, y: 10 })).toBe('vertical');
  });
  it('in a corner, or inside the span, is aligned', () => {
    expect(placementFor(a, b, { x: 80, y: 40 })).toBe('aligned');
    expect(placementFor(a, b, { x: 30, y: 10 })).toBe('aligned');
  });
});

describe('chooseTwoPoints', () => {
  it('a pair above a sloped span gives the horizontal distance, ordered left to right', () => {
    const r = chooseTwoPoints(pt('p2', 60, 0), pt('p1', 0, 20), { x: 30, y: 50 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidate.kind).toBe('horizontalDistance');
    expect(r.candidate).toMatchObject({ a: { entity: 'p1' }, b: { entity: 'p2' }, measure: 60 });
  });

  it('beside the span, the vertical distance is ordered bottom to top', () => {
    const r = chooseTwoPoints(pt('top', 0, 30), pt('bottom', 0, 0), { x: 40, y: 15 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidate).toMatchObject({ kind: 'verticalDistance', a: { entity: 'bottom' }, b: { entity: 'top' }, measure: 30 });
  });

  it('a pointer in the corner gives the aligned distance, keeping the picked order', () => {
    const r = chooseTwoPoints(pt('a', 0, 0), pt('b', 30, 40), { x: 100, y: 100 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidate).toMatchObject({ kind: 'distance', a: { entity: 'a' }, b: { entity: 'b' } });
    expect(r.candidate.measure).toBeCloseTo(50, 9);
  });

  it('coincident points have nothing to measure', () => {
    const r = chooseTwoPoints(pt('a', 5, 5), pt('b', 5, 5), { x: 0, y: 0 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/same place/);
  });

  it('a horizontal placement across two points with equal x falls back to the aligned distance, not a zero horizontal one', () => {
    const r = chooseTwoPoints(pt('a', 10, 0), pt('b', 10, 25), { x: 12, y: 60 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidate.kind).toBe('distance');
    expect(r.candidate.measure).toBeCloseTo(25, 9);
  });
});

describe('chooseLineLength: a line is measured between its ends', () => {
  it('a line gives its length, and the pointer chooses the direction', () => {
    const l = line('l1', { x: 0, y: 0 }, { x: 60, y: 0 });
    const above = chooseLineLength(l, { x: 30, y: 9 });
    expect(above).toMatchObject({ ok: true, candidate: { kind: 'horizontalDistance', measure: 60 } });
    const aligned = chooseLineLength(l, { x: 200, y: 200 });
    expect(aligned).toMatchObject({ ok: true, candidate: { kind: 'distance', measure: 60 } });
  });

  it('a zero-length line has no length to dimension', () => {
    const r = chooseLineLength(line('l9', { x: 4, y: 4 }, { x: 4, y: 4 }), { x: 0, y: 0 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/no length/);
  });
});

describe('chooseAngle: two lines', () => {
  it('two lines that cross give their angle in degrees', () => {
    const r = chooseAngle(line('a', { x: 0, y: 0 }, { x: 10, y: 0 }), line('b', { x: 0, y: 0 }, { x: 0, y: 10 }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidate).toMatchObject({ kind: 'angle', a: 'a', b: 'b' });
    expect(r.candidate.measure).toBeCloseTo(90, 9);
  });

  it('parallel lines make no angle: the angle tool refuses them, and the distance between them is the dimension', () => {
    const r = chooseAngle(line('a', { x: 0, y: 0 }, { x: 10, y: 0 }), line('b', { x: 0, y: 5 }, { x: 10, y: 5 }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/parallel/);
    expect(r.error).toMatch(/distance/);
  });

  it('anti-parallel lines are parallel too', () => {
    const r = chooseAngle(line('a', { x: 0, y: 0 }, { x: 10, y: 0 }), line('b', { x: 10, y: 5 }, { x: 0, y: 5 }));
    expect(r.ok).toBe(false);
  });

  it('nearly parallel lines within the parallel tolerance are refused as an angle', () => {
    const eps = (PARALLEL_TOLERANCE_DEG / 2) * (Math.PI / 180);
    const r = chooseAngle(line('a', { x: 0, y: 0 }, { x: 100, y: 0 }), line('b', { x: 0, y: 0 }, { x: 100, y: 100 * Math.tan(eps) }));
    expect(r.ok).toBe(false);
  });

  it('nearly parallel lines above the parallel tolerance still give a small, valid angle', () => {
    const angle = 0.5;
    const t = Math.tan((angle * Math.PI) / 180);
    const r = chooseAngle(line('a', { x: 0, y: 0 }, { x: 100, y: 0 }), line('b', { x: 0, y: 0 }, { x: 100, y: 100 * t }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidate.measure).toBeCloseTo(angle, 6);
  });

  it('a line with no length has no angle', () => {
    const r = chooseAngle(line('a', { x: 3, y: 3 }, { x: 3, y: 3 }), line('b', { x: 0, y: 0 }, { x: 0, y: 10 }));
    expect(r.ok).toBe(false);
  });

  it('a line picked twice is refused', () => {
    const l = line('a', { x: 0, y: 0 }, { x: 10, y: 3 });
    const r = chooseAngle(l, l);
    expect(r.ok).toBe(false);
  });
});

describe('chooseDimension: the kind from the picks and the pointer', () => {
  const pointer = { x: 0, y: 0 };

  it('one line is its length, one circle its diameter, one arc its radius', () => {
    expect(chooseDimension([line('l', { x: 0, y: 0 }, { x: 5, y: 0 })], pointer)).toMatchObject({ ok: true, candidate: { kind: 'distance' } });
    expect(chooseDimension([{ kind: 'circle', id: 'k', radius: 4, centre: { x: 0, y: 0 } }], pointer)).toMatchObject({ ok: true, candidate: { kind: 'diameter', measure: 8 } });
    expect(chooseDimension([{ kind: 'arc', id: 'r', radius: 3, centre: { x: 0, y: 0 } }], pointer)).toMatchObject({ ok: true, candidate: { kind: 'radius', measure: 3 } });
  });

  it('a circle of zero radius has no size', () => {
    const r = chooseDimension([{ kind: 'circle', id: 'k', radius: 0, centre: { x: 0, y: 0 } }], pointer);
    expect(r.ok).toBe(false);
  });

  it('no picks is a request for a pick, not a dimension', () => {
    const r = chooseDimension([], pointer);
    expect(r.ok).toBe(false);
  });

  it('one point is not yet a dimension', () => {
    const r = chooseDimension([pt('a', 0, 0)], pointer);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/second point/);
  });

  it('a point and a line is the perpendicular distance from the point to the line, in either pick order', () => {
    const picks: DimensionTarget[] = [pt('a', 0, 0), line('l', { x: 5, y: 5 }, { x: 9, y: 5 })];
    const r = chooseDimension(picks, pointer);
    expect(r).toMatchObject({ ok: true, candidate: { kind: 'distanceToLine', a: { entity: 'a', point: 'self' }, line: 'l', measure: 5 } });
    expect(chooseDimension([picks[1]!, picks[0]!], pointer)).toMatchObject({ ok: true, candidate: { kind: 'distanceToLine', measure: 5 } });
  });

  it('a point on the line has no distance to measure, and that is said', () => {
    const r = chooseDimension([pt('a', 6, 5), line('l', { x: 5, y: 5 }, { x: 9, y: 5 })], pointer);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/on the line/);
  });

  it('a circle centre and a line is the distance from the centre to the line', () => {
    const k = { kind: 'circle' as const, id: 'k', radius: 2, centre: { x: 10, y: 15 } };
    const r = chooseDimension([k, line('l', { x: 0, y: 0 }, { x: 100, y: 0 })], pointer);
    expect(r).toMatchObject({ ok: true, candidate: { kind: 'distanceToLine', a: { entity: 'k', point: 'center' }, line: 'l', measure: 15 } });
  });

  it('two parallel lines get the distance between them, measured from the second line to the first', () => {
    const r = chooseDimension([line('a', { x: 0, y: 0 }, { x: 9, y: 0 }), line('b', { x: 0, y: 4 }, { x: 9, y: 4 })], pointer);
    expect(r).toMatchObject({ ok: true, candidate: { kind: 'distanceBetweenLines', a: 'a', b: 'b', measure: 4 } });
  });

  it('two lines that are not parallel get their angle, and a tilt just above the tolerance is an angle', () => {
    const r = chooseDimension([line('a', { x: 0, y: 0 }, { x: 10, y: 0 }), line('b', { x: 0, y: 0 }, { x: 10, y: 10 })], pointer);
    expect(r.ok && r.candidate.kind === 'angle' && Math.abs(r.candidate.measure - 45) < 1e-9).toBe(true);
  });

  it('a line pair that lies on top of itself has no distance', () => {
    const r = chooseDimension([line('a', { x: 0, y: 0 }, { x: 9, y: 0 }), line('b', { x: 2, y: 0 }, { x: 7, y: 0 })], pointer);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/on top of each other/);
  });

  it('two points at one place are refused', () => {
    const r = chooseDimension([pt('a', 2, 2), pt('a', 2, 2)], pointer);
    expect(r.ok).toBe(false);
  });
});

describe('constraintKindOf and graphicKindOf map candidates to the schema', () => {
  it('each candidate becomes the schema kind that holds it, with its value', () => {
    const c = chooseTwoPoints(pt('a', 0, 0), pt('b', 60, 0), { x: 30, y: 10 });
    if (!c.ok) throw new Error('expected a candidate');
    expect(constraintKindOf(c.candidate, '60 mm')).toEqual({
      kind: 'horizontalDistance',
      a: { entity: 'a', point: 'self' },
      b: { entity: 'b', point: 'self' },
      value: { expr: '60 mm' },
    });
    expect(graphicKindOf(c.candidate)).toBe('horizontal');
  });

  it('an angle is held by the two line ids', () => {
    const r = chooseAngle(line('a', { x: 0, y: 0 }, { x: 10, y: 0 }), line('b', { x: 0, y: 0 }, { x: 0, y: 10 }));
    if (!r.ok) throw new Error('expected a candidate');
    expect(constraintKindOf(r.candidate, '90 deg')).toEqual({ kind: 'angle', a: 'a', b: 'b', value: { expr: '90 deg' } });
  });
});

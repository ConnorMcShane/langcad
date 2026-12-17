import { describe, expect, it } from 'vitest';
import { arcThroughPoints, closestOnCurve, curveIntersections, tangentArc, tangentPointsFrom, arcStart, arcEnd, sampleCurve, type ArcCurve } from '../geometry/curves';
import { resolveSketch } from '../geometry/resolve';
import { findRegions, pointInPolygon, signedArea } from '../geometry/regions';
import { constraintBadges, dimensionGraphics, formatValue, parseLiteral } from '../geometry/dimensions';
import { slotGeometry } from '../geometry/slot';
import { dist, polar } from '../geometry/vec2';
import type { SketchConstraint, SketchEntity } from '../model/types';

const near = (a: { x: number; y: number }, b: { x: number; y: number }, eps = 1e-6) => {
  expect(Math.abs(a.x - b.x)).toBeLessThan(eps);
  expect(Math.abs(a.y - b.y)).toBeLessThan(eps);
};

describe('curves', () => {
  it('arc through three points: start is the counter-clockwise start', () => {
    const r = arcThroughPoints({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 });
    expect(r).not.toBeNull();
    expect(r!.startIsFirst).toBe(true);
    near(arcStart(r!.arc), { x: 1, y: 0 });
    near(arcEnd(r!.arc), { x: -1, y: 0 });
    expect(r!.arc.sweep).toBeCloseTo(Math.PI);
  });

  it('arc through collinear points is null', () => {
    expect(arcThroughPoints({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 })).toBeNull();
  });

  it('tangent arc leaves along the direction and is tangent there', () => {
    const r = tangentArc({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 10, y: 10 });
    expect(r).not.toBeNull();
    // The radius to the start point is perpendicular to the direction.
    const radial = { x: 0 - r!.arc.c.x, y: 0 - r!.arc.c.y };
    expect(Math.abs(radial.x * 1 + radial.y * 0)).toBeLessThan(1e-6);
    expect(dist(r!.arc.c, { x: 10, y: 10 })).toBeCloseTo(r!.arc.r);
  });

  it('tangent points from an external point lie on the circle at right angles to the radius', () => {
    const pts = tangentPointsFrom({ x: 20, y: 0 }, { x: 0, y: 0 }, 10);
    expect(pts).toHaveLength(2);
    for (const t of pts) {
      expect(dist(t, { x: 0, y: 0 })).toBeCloseTo(10);
      const v = { x: 20 - t.x, y: 0 - t.y };
      expect(t.x * v.x + t.y * v.y).toBeCloseTo(0, 6);
    }
  });

  it('a point inside a circle has no tangent points', () => {
    expect(tangentPointsFrom({ x: 1, y: 0 }, { x: 0, y: 0 }, 10)).toEqual([]);
  });

  it('line and circle intersections; arc drops points outside its sweep', () => {
    const line = { kind: 'line' as const, a: { x: -20, y: 0 }, b: { x: 20, y: 0 } };
    const circle = { kind: 'circle' as const, c: { x: 0, y: 0 }, r: 5 };
    expect(curveIntersections(line, circle)).toHaveLength(2);
    const halfArc: ArcCurve = { kind: 'arc', c: { x: 0, y: 0 }, r: 5, a0: 0, sweep: Math.PI / 2 };
    const hits = curveIntersections(line, halfArc);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.x).toBeCloseTo(5);
  });

  it('two circles intersect in two points', () => {
    const a = { kind: 'circle' as const, c: { x: 0, y: 0 }, r: 5 };
    const b = { kind: 'circle' as const, c: { x: 6, y: 0 }, r: 5 };
    expect(curveIntersections(a, b)).toHaveLength(2);
  });

  it('closest point on an arc outside its sweep is an end point', () => {
    const arc: ArcCurve = { kind: 'arc', c: { x: 0, y: 0 }, r: 5, a0: 0, sweep: Math.PI / 2 };
    near(closestOnCurve(arc, { x: -5, y: -0.1 }), arcEnd(arc));
  });

  it('sampling a circle starts and ends at the same point', () => {
    const pts = sampleCurve({ kind: 'circle', c: { x: 0, y: 0 }, r: 10 }, 0.02);
    near(pts[0]!, pts[pts.length - 1]!);
    expect(pts.length).toBeGreaterThan(30);
  });
});

describe('resolve', () => {
  it('reports a line that refers to a missing point', () => {
    const r = resolveSketch([{ id: 'l', kind: 'line', start: 'x', end: 'y' }]);
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.curves).toHaveLength(0);
  });

  it('solved overrides move points', () => {
    const r = resolveSketch([{ id: 'p', kind: 'point', x: 0, y: 0 }], { p: { x: 3, y: 4 } });
    expect(r.points.get('p')).toEqual({ x: 3, y: 4 });
  });
});

describe('regions', () => {
  const square = (id0: string, s: number): SketchEntity[] => {
    const p = (k: number, x: number, y: number): SketchEntity => ({ id: `${id0}p${k}`, kind: 'point', x, y });
    return [
      p(0, 0, 0), p(1, s, 0), p(2, s, s), p(3, 0, s),
      { id: `${id0}a`, kind: 'line', start: `${id0}p0`, end: `${id0}p1` },
      { id: `${id0}b`, kind: 'line', start: `${id0}p1`, end: `${id0}p2` },
      { id: `${id0}c`, kind: 'line', start: `${id0}p2`, end: `${id0}p3` },
      { id: `${id0}d`, kind: 'line', start: `${id0}p3`, end: `${id0}p0` },
    ];
  };

  it('a closed loop of lines is one region', () => {
    const regions = findRegions(resolveSketch(square('s', 10)));
    expect(regions).toHaveLength(1);
    expect(signedArea(regions[0]!.outer)).toBeGreaterThan(0);
    expect(regions[0]!.holes).toHaveLength(0);
  });

  it('a circle inside a loop becomes a hole', () => {
    const entities = [...square('s', 40), { id: 'c0', kind: 'point', x: 20, y: 20 } as SketchEntity, { id: 'k', kind: 'circle', center: 'c0', radius: 5 } as SketchEntity];
    const regions = findRegions(resolveSketch(entities));
    expect(regions).toHaveLength(1);
    expect(regions[0]!.holes).toHaveLength(1);
    expect(pointInPolygon({ x: 20, y: 20 }, regions[0]!.holes[0]!)).toBe(true);
  });

  it('an open chain is not a region', () => {
    const entities = square('s', 10).slice(0, 6);
    expect(findRegions(resolveSketch(entities))).toHaveLength(0);
  });

  it('construction loops are not shaded', () => {
    const entities = square('s', 10).map((e) => (e.kind === 'line' ? { ...e, construction: true } : e));
    expect(findRegions(resolveSketch(entities))).toHaveLength(0);
  });
});

describe('dimensions', () => {
  const entities: SketchEntity[] = [
    { id: 'a', kind: 'point', x: 0, y: 0 },
    { id: 'b', kind: 'point', x: 40, y: 0 },
    { id: 'c', kind: 'point', x: 0, y: 0 },
    { id: 'o', kind: 'point', x: 0, y: 0 },
    { id: 'k', kind: 'circle', center: 'o', radius: 9 },
    { id: 'L1', kind: 'line', start: 'a', end: 'b' },
  ];
  const c = (id: string, constraint: SketchConstraint['constraint']): SketchConstraint => ({ id, enabled: true, constraint });

  it('parses plain literals and keeps expressions as text', () => {
    expect(parseLiteral('40 mm')).toEqual({ value: 40, unit: 'mm' });
    expect(parseLiteral('30 deg')).toEqual({ value: 30, unit: 'deg' });
    expect(parseLiteral('2 * wall')).toBeNull();
  });

  it('formats radius and diameter labels', () => {
    expect(formatValue('radius', 9, '9 mm')).toBe('R9');
    expect(formatValue('diameter', 18, '18 mm')).toBe('⌀18');
    expect(formatValue('linear', null, 'wall')).toBe('wall');
  });

  it('a linear dimension draws three lines and an editable label', () => {
    const g = dimensionGraphics(resolveSketch(entities), [c('d1', { kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: { expr: '40 mm' } })]);
    expect(g).toHaveLength(1);
    expect(g[0]!.kind).toBe('linear');
    expect(g[0]!.value).toBe(40);
    expect(g[0]!.lines).toHaveLength(3);
  });

  it('radius and diameter dimensions use the circle', () => {
    const g = dimensionGraphics(resolveSketch(entities), [c('r', { kind: 'radius', entity: 'k', value: { expr: '9 mm' } }), c('d', { kind: 'diameter', entity: 'k', value: { expr: '18 mm' } })]);
    expect(g.map((x) => x.kind)).toEqual(['radius', 'diameter']);
  });

  it('horizontal constraints get a badge beside the line', () => {
    const badges = constraintBadges(resolveSketch(entities), [c('h', { kind: 'horizontal', line: 'L1' })]);
    expect(badges).toHaveLength(1);
    expect(badges[0]!.text).toBe('H');
  });

  it('parallel and equal relations between two construction lines get no badge (helper lines of a pattern); the same relation on solid lines does', () => {
    const pts = [
      { id: 'a', kind: 'point' as const, x: 0, y: 0 },
      { id: 'b', kind: 'point' as const, x: 10, y: 0 },
      { id: 'c', kind: 'point' as const, x: 0, y: 5 },
      { id: 'd', kind: 'point' as const, x: 10, y: 5 },
    ];
    const lines = (construction: boolean) => [
      { id: 'l1', kind: 'line' as const, start: 'a', end: 'b', construction },
      { id: 'l2', kind: 'line' as const, start: 'c', end: 'd', construction },
    ];
    const rel = [c('k1', { kind: 'parallel', a: 'l1', b: 'l2' }), c('k2', { kind: 'equal', a: 'l1', b: 'l2' })];
    expect(constraintBadges(resolveSketch([...pts, ...lines(true)]), rel)).toEqual([]);
    expect(constraintBadges(resolveSketch([...pts, ...lines(false)]), rel).map((b) => b.text).sort()).toEqual(['=', '∥']);
    // A construction line's horizontal (the master of a pattern) has no badge either; a solid line keeps its H.
    expect(constraintBadges(resolveSketch([...pts, ...lines(true)]), [c('h', { kind: 'horizontal', line: 'l1' })])).toEqual([]);
    expect(constraintBadges(resolveSketch([...pts, ...lines(false)]), [c('h', { kind: 'horizontal', line: 'l1' })]).map((b) => b.text)).toEqual(['H']);
  });
});

describe('slot geometry', () => {
  it('sides are tangent to both end arcs and the arcs are semicircles', () => {
    const g = slotGeometry({ x: 0, y: 0 }, { x: 20, y: 0 }, 3, { x: 10, y: 5 });
    expect(g).not.toBeNull();
    // Top side is at y = +3, and the end arcs have radius 3.
    expect(g!.topStart.y).toBeCloseTo(3);
    expect(g!.topEnd.y).toBeCloseTo(3);
    expect(g!.arc1.r).toBe(3);
    expect(g!.arc1.sweep).toBeCloseTo(Math.PI);
    near(polar(g!.arc1.c, g!.arc1.r, g!.arc1.a0), g!.topStart);
  });

  it('degenerate slots are null', () => {
    expect(slotGeometry({ x: 0, y: 0 }, { x: 0, y: 0 }, 3, { x: 1, y: 1 })).toBeNull();
    expect(slotGeometry({ x: 0, y: 0 }, { x: 1, y: 0 }, 0, { x: 1, y: 1 })).toBeNull();
  });
});

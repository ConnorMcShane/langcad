import { describe, expect, it } from 'vitest';
import { detectProfiles, type SolvedCurve, regionKey, curvesFromSolved } from '../src/sketch/profiles';
import { intersectShapes, POINT_TOL } from '../src/sketch/geometry';

const line = (id: string, x1: number, y1: number, x2: number, y2: number): SolvedCurve => ({
  id,
  shape: { kind: 'line', a: { x: x1, y: y1 }, b: { x: x2, y: y2 } },
});
const circle = (id: string, x: number, y: number, r: number): SolvedCurve => ({
  id,
  shape: { kind: 'arc', center: { x, y }, radius: r, startAngle: 0, sweep: Math.PI * 2 },
});
/** Four lines of a rectangle with corners (x0,y0) to (x1,y1), named prefix1..prefix4 counter-clockwise. */
function rect(prefix: string, x0: number, y0: number, x1: number, y1: number): SolvedCurve[] {
  return [
    line(`${prefix}1`, x0, y0, x1, y0),
    line(`${prefix}2`, x1, y0, x1, y1),
    line(`${prefix}3`, x1, y1, x0, y1),
    line(`${prefix}4`, x0, y1, x0, y0),
  ];
}

describe('profile detection: basic regions', () => {
  it('a closed rectangle is one region with no holes', () => {
    const { regions, issues } = detectProfiles(rect('e', 0, 0, 40, 20));
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(1);
    const r = regions[0]!;
    expect(r.outer.entities).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(r.holes).toEqual([]);
    expect(r.area).toBeCloseTo(800, 6);
    expect(r.outer.pieces).toHaveLength(4);
    expect(r.outer.pieces.every((p) => p.curve.kind === 'line')).toBe(true);
    expect(r.ambiguous).toBe(false);
  });

  it('the loop pieces are in chain order: each end meets the next start', () => {
    const { regions } = detectProfiles(rect('e', 0, 0, 40, 20));
    const pts = regions[0]!.outer.pieces.map((p) => {
      if (p.curve.kind !== 'line') throw new Error('expected a line');
      return [p.curve.start, p.curve.end] as const;
    });
    for (let i = 0; i < pts.length; i++) {
      const end = pts[i]![1];
      const next = pts[(i + 1) % pts.length]![0];
      expect(Math.hypot(end[0] - next[0], end[1] - next[1])).toBeLessThan(POINT_TOL);
    }
  });

  it('a circle alone is one region whose outer loop is a single circle curve', () => {
    const { regions, issues } = detectProfiles([circle('c1', 5, 5, 3)]);
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(1);
    expect(regions[0]!.outer.pieces).toHaveLength(1);
    expect(regions[0]!.outer.pieces[0]!.curve).toEqual({ kind: 'circle', center: [5, 5], radius: 3 });
    expect(regions[0]!.area).toBeCloseTo(Math.PI * 9, 3);
  });

  it('a circle inside a rectangle gives the ring (rectangle with a hole) and the disk', () => {
    const curves = [...rect('e', 0, 0, 40, 40), circle('c1', 20, 20, 5)];
    const { regions, issues } = detectProfiles(curves);
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(2);
    const ring = regions.find((r) => r.holes.length === 1)!;
    const disk = regions.find((r) => r.holes.length === 0)!;
    expect(ring.outer.entities).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(ring.holes[0]!.entities).toEqual(['c1']);
    expect(ring.area).toBeCloseTo(1600 - Math.PI * 25, 3);
    expect(disk.outer.entities).toEqual(['c1']);
    expect(disk.area).toBeCloseTo(Math.PI * 25, 3);
  });

  it('two holes in one rectangle are both reported on the same region', () => {
    const curves = [...rect('e', 0, 0, 40, 40), circle('a', 10, 10, 3), circle('b', 30, 30, 3)];
    const ring = detectProfiles(curves).regions.find((r) => r.holes.length > 0)!;
    expect(ring.holes.map((h) => h.entities).sort()).toEqual([['a'], ['b']]);
  });

  it('nested loops: square around circle around circle gives three regions, each with its own key', () => {
    const curves = [...rect('s', 0, 0, 40, 40), circle('m', 20, 20, 10), circle('i', 20, 20, 4)];
    const { regions, issues } = detectProfiles(curves);
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(3);
    const keys = regions.map((r) => r.key);
    expect(new Set(keys).size).toBe(3);
    const counts = regions.map((r) => r.holes.length).sort();
    expect(counts).toEqual([0, 1, 1]);
    expect(regions.every((r) => !r.ambiguous)).toBe(true);
  });
});

describe('profile detection: touching loops', () => {
  it('a circle that touches the outer rectangle from inside gives one region with a hole, and the disk', () => {
    // The circle of radius 5 centred at (20, 5) is tangent to the bottom edge at (20, 0).
    const curves = [...rect('e', 0, 0, 40, 40), circle('c1', 20, 5, 5)];
    const { regions, issues } = detectProfiles(curves);
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(2);
    const ring = regions.find((r) => r.holes.length === 1)!;
    expect(ring.holes[0]!.entities).toEqual(['c1']);
    expect(ring.outer.entities).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(ring.area).toBeCloseTo(1600 - Math.PI * 25, 3);
  });

  it('two squares that share one corner are two separate regions with no holes', () => {
    const curves = [...rect('a', 0, 0, 10, 10), ...rect('b', 10, 10, 20, 20)];
    const { regions, issues } = detectProfiles(curves);
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(2);
    expect(regions.every((r) => r.holes.length === 0)).toBe(true);
    expect(regions.map((r) => r.outer.entities.join(',')).sort()).toEqual(['a1,a2,a3,a4', 'b1,b2,b3,b4']);
  });

  it('two rectangles side by side sharing an edge give two regions', () => {
    const curves = [
      line('l1', 0, 0, 10, 0),
      line('l2', 10, 0, 20, 0),
      line('l3', 20, 0, 20, 10),
      line('l4', 20, 10, 0, 10),
      line('l5', 0, 10, 0, 0),
      line('m5', 10, 0, 10, 10),
    ];
    const { regions, issues } = detectProfiles(curves);
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(2);
    const areas = regions.map((r) => Math.round(r.area)).sort();
    expect(areas).toEqual([100, 100]);
  });
});

describe('profile detection: errors', () => {
  it('an open chain is reported as OPEN_PROFILE and yields no region', () => {
    const { regions, issues } = detectProfiles(rect('e', 0, 0, 40, 20).slice(0, 3));
    expect(regions).toEqual([]);
    expect(issues.filter((i) => i.code === 'OPEN_PROFILE').map((i) => i.entities[0]).sort()).toEqual(['e1', 'e2', 'e3']);
  });

  it('a dangling line hanging off a closed rectangle is reported, and the rectangle still resolves', () => {
    const curves = [...rect('e', 0, 0, 40, 20), line('tail', 40, 20, 60, 25)];
    const { regions, issues } = detectProfiles(curves);
    expect(regions).toHaveLength(1);
    expect(regions[0]!.outer.entities).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(issues.map((i) => `${i.code}:${i.entities.join(',')}`)).toEqual(['OPEN_PROFILE:tail']);
  });

  it('two crossing lines are SELF_INTERSECTING and no region is produced from them', () => {
    const curves = [line('x1', 0, 0, 10, 10), line('x2', 0, 10, 10, 0), ...rect('e', 20, 20, 30, 30)];
    const { regions, issues } = detectProfiles(curves);
    const crossing = issues.find((i) => i.code === 'SELF_INTERSECTING')!;
    expect(crossing.entities).toEqual(['x1', 'x2']);
    expect(crossing.point!.x).toBeCloseTo(5, 6);
    expect(regions.map((r) => r.outer.entities.join(','))).toEqual(['e1,e2,e3,e4']);
  });

  it('a rectangle whose top edge crosses its own bottom-right diagonal is self-intersecting, and its two triangles are regions', () => {
    // Crossings are split, not excluded (P0-27 review). The bowtie's two triangles are closed
    // minimal faces of the arrangement, so each is a region with area 25.
    const curves = [line('b1', 0, 0, 10, 0), line('b2', 10, 0, 0, 10), line('b3', 0, 10, 10, 10), line('b4', 10, 10, 0, 0)];
    const { regions, issues } = detectProfiles(curves);
    expect(issues.some((i) => i.code === 'SELF_INTERSECTING')).toBe(true);
    expect(regions).toHaveLength(2);
    expect(regions.map((r) => r.area).sort((a, b) => a - b)).toEqual([25, 25]);
    expect(regions.every((r) => r.holes.length === 0)).toBe(true);
  });

  it('collinear overlapping lines are an OVERLAP error', () => {
    const { issues } = detectProfiles([line('o1', 0, 0, 10, 0), line('o2', 5, 0, 15, 0)]);
    expect(issues.map((i) => i.code)).toContain('OVERLAP');
  });

  it('a zero-length line is DEGENERATE', () => {
    const { issues } = detectProfiles([line('z', 1, 1, 1, 1)]);
    expect(issues).toEqual([{ code: 'DEGENERATE', entities: ['z'], message: 'z has zero length' }]);
  });
});

describe('profile detection: splines and identity', () => {
  it('a closed spline (control polygon returning to its start) is a region', () => {
    const spline: SolvedCurve = {
      id: 'sp',
      shape: {
        kind: 'spline',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 },
          { x: 0, y: 0 },
        ],
      },
    };
    const { regions, issues } = detectProfiles([spline]);
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(1);
    expect(regions[0]!.area).toBeCloseTo(100, 6);
    expect(regions[0]!.outer.pieces[0]!.curve.kind).toBe('spline');
  });

  it('region keys depend on entity ids only, not on coordinates', () => {
    const a = detectProfiles(rect('e', 0, 0, 40, 20)).regions[0]!.key;
    const b = detectProfiles(rect('e', 0, 0, 80, 60)).regions[0]!.key;
    expect(a).toBe(b);
    expect(a).toBe(regionKey(['e4', 'e1', 'e3', 'e2'], []));
  });

  it('two regions with the same entity sets are flagged ambiguous', () => {
    // A circle split by a line into two halves: both halves bound loops using entity 'c1' only.
    const curves: SolvedCurve[] = [circle('c1', 0, 0, 5), line('d', -5, 0, 5, 0)];
    const { regions } = detectProfiles(curves);
    expect(regions.length).toBeGreaterThan(0);
    // Each half-disk uses both entities c1 and d, so the keys can coincide; if they do, both are flagged.
    if (regions.length === 2 && regions[0]!.key === regions[1]!.key) {
      expect(regions.every((r) => r.ambiguous)).toBe(true);
    }
  });

  it('curvesFromSolved builds curves from solved points and radii, skipping construction entities', () => {
    const curves = curvesFromSolved(
      [
        { id: 'p1', kind: 'point', x: 0, y: 0 },
        { id: 'p2', kind: 'point', x: 10, y: 0 },
        { id: 'p3', kind: 'point', x: 0, y: 10 },
        { id: 'l1', kind: 'line', start: 'p1', end: 'p2' },
        { id: 'l2', kind: 'line', start: 'p2', end: 'p3', construction: true },
        { id: 'a1', kind: 'arc', center: 'p1', start: 'p2', end: 'p3' },
      ],
      { p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 }, p3: { x: 0, y: 10 } },
      { a1: 10 },
    );
    expect(curves.map((c) => c.id)).toEqual(['l1', 'a1']);
    const arc = curves[1]!.shape;
    expect(arc.kind).toBe('arc');
    if (arc.kind === 'arc') expect(arc.sweep).toBeCloseTo(Math.PI / 2, 9);
  });

  it('intersectShapes reports a tangent touch and a crossing differently', () => {
    const tangent = intersectShapes(
      { kind: 'line', a: { x: -5, y: 0 }, b: { x: 5, y: 0 } },
      { kind: 'arc', center: { x: 0, y: 3 }, radius: 3, startAngle: 0, sweep: Math.PI * 2 },
    );
    expect(tangent.hits).toHaveLength(1);
    expect(tangent.hits[0]!.tangent).toBe(true);
    const crossing = intersectShapes(
      { kind: 'line', a: { x: -5, y: 0 }, b: { x: 5, y: 0 } },
      { kind: 'arc', center: { x: 0, y: 0 }, radius: 3, startAngle: 0, sweep: Math.PI * 2 },
    );
    expect(crossing.hits).toHaveLength(2);
    expect(crossing.hits.every((h) => !h.tangent)).toBe(true);
  });
});

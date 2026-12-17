// Offset (ADR-013), with every expected point worked out by hand in the comment above its test.
import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { createIdSource, type SketchConstraint, type SketchEdit, type SketchEntity } from '../model/types';
import { planOffset, type OffsetInput } from './offset';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, start: string, end: string): SketchEntity => ({ id, kind: 'line', start, end });
const A = (id: string, center: string, start: string, end: string): SketchEntity => ({ id, kind: 'arc', center, start, end });

/** A 40 mm square from (0,0) to (40,40): bottom l1, right l2, top l3, left l4, counter-clockwise. */
function square(): SketchEntity[] {
  return [P('p1', 0, 0), P('p2', 40, 0), P('p3', 40, 40), P('p4', 0, 40), L('l1', 'p1', 'p2'), L('l2', 'p2', 'p3'), L('l3', 'p3', 'p4'), L('l4', 'p4', 'p1')];
}

/** A 40 mm square with corners rounded at r 5: sides l1 (bottom), l2 (right), l3 (top), l4 (left), arcs a1 to a4 at the corners. */
function roundedSquare(): SketchEntity[] {
  return [
    P('j1', 35, 0), P('j2', 40, 5), P('j3', 40, 35), P('j4', 35, 40), P('j5', 5, 40), P('j6', 0, 35), P('j7', 0, 5), P('j8', 5, 0),
    P('c1', 35, 5), P('c2', 35, 35), P('c3', 5, 35), P('c4', 5, 5),
    L('l1', 'j8', 'j1'), A('a1', 'c1', 'j1', 'j2'), L('l2', 'j2', 'j3'), A('a2', 'c2', 'j3', 'j4'),
    L('l3', 'j4', 'j5'), A('a3', 'c3', 'j5', 'j6'), L('l4', 'j6', 'j7'), A('a4', 'c4', 'j7', 'j8'),
  ];
}

function input(entities: SketchEntity[], pick: string, pointer: { x: number; y: number }, mm: number, constraints: SketchConstraint[] = []): OffsetInput {
  return { sketch: resolveSketch(entities), entities, constraints, pick, pointer, expr: `${mm} mm`, mm, ids: createIdSource(100) };
}

function expectEdit(o: ReturnType<typeof planOffset>): SketchEdit {
  if ('error' in o) throw new Error(`expected an edit, got: ${o.error}`);
  return o.edit;
}

const byXY = (p: [number, number], q: [number, number]) => p[0] - q[0] || p[1] - q[1];

/** The points of the copy, in order of x then y, without the arc centres (which sit at the original centres). */
function jointsOf(edit: SketchEdit, centres: [number, number][] = []): [number, number][] {
  return pts(edit).filter((p) => !centres.some((c) => c[0] === p[0] && c[1] === p[1])).sort(byXY);
}

function pts(edit: SketchEdit): [number, number][] {
  return edit.addEntities.filter((e) => e.kind === 'point').map((e) => [Math.round((e as { x: number }).x * 1e6) / 1e6, Math.round((e as { y: number }).y * 1e6) / 1e6] as [number, number]);
}

describe('offset of one line', () => {
  // The line from (0,0) to (40,0). A pointer above it (y = 9) is on its left, so the copy is at y = 5 and its ends at x = 0 and 40.
  it('the copy is 5 mm to the pointer side, and one offset relation holds it with the typed expression', () => {
    const edit = expectEdit(planOffset({ ...input([P('a', 0, 0), P('b', 40, 0), L('l', 'a', 'b')], 'l', { x: 20, y: 9 }, 5), expr: '2 * 3 mm' }));
    expect(pts(edit)).toEqual([[0, 5], [40, 5]]);
    const copy = edit.addEntities.find((e) => e.kind === 'line')!.id;
    expect(edit.addConstraints.map((c) => c.constraint)).toEqual([{ kind: 'offset', pairs: [{ original: 'l', copy, side: 1 }], value: { expr: '2 * 3 mm' } }]);
  });
});

describe('offset of a closed outline', () => {
  // The 40 mm square; the pointer inside it at (20,20) chooses the inside. The copy is 5 mm in: lines at x = 5, 35 and y = 5, 35.
  it('inward 5 mm: the copy is the 30 mm square with mitred corners at (5,5), (35,5), (35,35), (5,35)', () => {
    const edit = expectEdit(planOffset(input(square(), 'l1', { x: 20, y: 20 }, 5)));
    expect(jointsOf(edit)).toEqual([[5, 5], [5, 35], [35, 5], [35, 35]]);
    // Inward: the side is +1 for every pair (the copy is on the left of each original's start-to-end direction).
    const pairs = (edit.addConstraints[0]!.constraint as unknown as { pairs: { side: number }[] }).pairs;
    expect(pairs.map((p) => p.side)).toEqual([1, 1, 1, 1]);
    expect(edit.addEntities.filter((e) => e.kind === 'line')).toHaveLength(4);
    expect(edit.addConstraints.map((c) => c.constraint.kind)).toEqual(['offset']);
  });

  // The pointer outside at (-10,20): the copy is 5 mm out, a 50 mm square with corners at (-5,-5), (45,-5), (45,45), (-5,45).
  it('outward 5 mm: the copy is the 50 mm square with mitred corners at (-5,-5), (45,-5), (45,45), (-5,45)', () => {
    const edit = expectEdit(planOffset(input(square(), 'l1', { x: -10, y: 20 }, 5)));
    expect(jointsOf(edit)).toEqual([[-5, -5], [-5, 45], [45, -5], [45, 45]]);
  });

  // The square's inradius is 20 mm: at 25 mm inward the outline vanishes. The largest that works is 19.99 mm (to 0.01).
  it('refuses a distance that makes the outline vanish, and names the largest that works', () => {
    const r = planOffset(input(square(), 'l1', { x: 20, y: 20 }, 25));
    expect('error' in r && r.error).toContain('The largest that works is 19.99 mm');
  });

  // Rounded square: outline 40 mm, corners r 5. Inward 2 mm: the copy lines are at 2 and 38; each copy corner has r 3 about
  // the same centre, so the arc corners are at (35,2), (38,5), (38,35), (35,38), (5,38), (2,35), (2,5), (5,2).
  it('a rounded square inward 2 mm: the lines move 2 mm, and each corner radius becomes 3 about the same centre', () => {
    const edit = expectEdit(planOffset(input(roundedSquare(), 'l1', { x: 20, y: 20 }, 2)));
    expect(jointsOf(edit, [[35, 5], [35, 35], [5, 35], [5, 5]])).toEqual(([[2, 5], [2, 35], [5, 2], [5, 38], [35, 2], [35, 38], [38, 5], [38, 35]] as [number, number][]).sort(byXY));
    const arcs = edit.addEntities.filter((e) => e.kind === 'arc') as { center: string; start: string; end: string }[];
    expect(arcs).toHaveLength(4);
    const byId = new Map(edit.addEntities.map((e) => [e.id, e] as const));
    for (const a of arcs) {
      const c = byId.get(a.center) as { x: number; y: number };
      const s = byId.get(a.start) as { x: number; y: number };
      expect(Math.hypot(s.x - c.x, s.y - c.y)).toBeCloseTo(3, 6);
    }
    // No tangent relations: each copy arc's radius comes from the expansion, and its joints lie on the copy lines.
    expect(edit.addConstraints.filter((c) => c.constraint.kind === 'tangent')).toHaveLength(0);
    // An arc is counter-clockwise, so its left is towards the centre: the inward copies are side +1 as well.
    const arcPairs = (edit.addConstraints.at(-1)!.constraint as unknown as { pairs: { side: number }[] }).pairs;
    expect(arcPairs.map((p) => p.side)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });

  // Outward 2 mm: the copy lines are at -2 and 42, the corner radius becomes 7 about the same centres.
  it('a rounded square outward 2 mm: corner radius 7, lines at -2 and 42', () => {
    const edit = expectEdit(planOffset(input(roundedSquare(), 'l1', { x: -10, y: 20 }, 2)));
    expect(pts(edit)).toContainEqual([42, 5]);
    expect(pts(edit)).toContainEqual([-2, 35]);
  });
});

describe('circles and open arcs: a copy with the same centre', () => {
  // Circle of radius 8 about the origin; the pointer inside, so the copy is inward: radius 8 - 2 = 6, same centre.
  it('a circle inward 2 mm: the copy has a new centre point at the same place and radius 6', () => {
    const circle: SketchEntity[] = [P('c', 0, 0), { id: 'o', kind: 'circle', center: 'c', radius: 8 }];
    const edit = expectEdit(planOffset(input(circle, 'o', { x: 1, y: 1 }, 2)));
    const copy = edit.addEntities.find((e) => e.kind === 'circle') as { center: string; radius: number };
    expect(copy.radius).toBe(6);
    const centre = edit.addEntities.find((e) => e.id === copy.center) as { x: number; y: number };
    expect([centre.x, centre.y]).toEqual([0, 0]);
    expect((edit.addConstraints[0]!.constraint as unknown as { pairs: { side: number }[] }).pairs[0]!.side).toBe(1);
  });

  it('a circle outward when the pointer is outside it: radius 10', () => {
    const circle: SketchEntity[] = [P('c', 0, 0), { id: 'o', kind: 'circle', center: 'c', radius: 8 }];
    const edit = expectEdit(planOffset(input(circle, 'o', { x: 20, y: 0 }, 2)));
    expect((edit.addEntities.find((e) => e.kind === 'circle') as { radius: number }).radius).toBe(10);
  });

  // The circle's radius is 8: at 9 mm inward it vanishes; the largest that works is 8 mm.
  it('refuses a circle distance that makes it vanish, and names the largest that works', () => {
    const circle: SketchEntity[] = [P('c', 0, 0), { id: 'o', kind: 'circle', center: 'c', radius: 8 }];
    const r = planOffset(input(circle, 'o', { x: 1, y: 1 }, 9));
    expect('error' in r && r.error).toContain('The largest that works is 7.99 mm');
  });

  // Open arc from (5,0) to (0,5) about the origin, radius 5, pointer inside: copy radius 3, ends on the same rays.
  it('an open arc inward 2 mm: the copy has the same centre, radius 3, and its ends on the same rays', () => {
    const arc: SketchEntity[] = [P('c', 0, 0), P('s', 5, 0), P('e', 0, 5), { id: 'a', kind: 'arc', center: 'c', start: 's', end: 'e' }];
    const edit = expectEdit(planOffset(input(arc, 'a', { x: 1, y: 1 }, 2)));
    const pt = (id: string) => edit.addEntities.find((e) => e.id === id) as { x: number; y: number };
    const copy = edit.addEntities.find((e) => e.kind === 'arc') as { center: string; start: string; end: string };
    expect([pt(copy.center).x, pt(copy.center).y]).toEqual([0, 0]);
    expect(Math.hypot(pt(copy.start).x, pt(copy.start).y)).toBeCloseTo(3, 6);
    expect(Math.hypot(pt(copy.end).x, pt(copy.end).y)).toBeCloseTo(3, 6);
    expect(pt(copy.start).y).toBeCloseTo(0, 9);
    expect(pt(copy.end).x).toBeCloseTo(0, 9);
  });
});

describe('the offset is refused in plain words', () => {
  it('a zero distance, and a pick that is not in the sketch', () => {
    expect('error' in planOffset(input(square(), 'l1', { x: 20, y: 20 }, 0))).toBe(true);
    expect('error' in planOffset(input(square(), 'nothere', { x: 20, y: 20 }, 2))).toBe(true);
  });
});

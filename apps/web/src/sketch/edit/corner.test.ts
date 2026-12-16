import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { createIdSource, type SketchConstraint, type SketchEdit, type SketchEntity } from '../model/types';
import { planCorners } from './corner';
import type { EditModel } from './rebuild';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, start: string, end: string): SketchEntity => ({ id, kind: 'line', start, end });

/** A 40 mm square from (0,0) to (40,40): bottom b, right r, top t, left l. */
function square(): EditModel {
  return {
    entities: [
      P('p1', 0, 0), P('p2', 40, 0), P('p3', 40, 40), P('p4', 0, 40),
      L('b', 'p1', 'p2'), L('r', 'p2', 'p3'), L('t', 'p3', 'p4'), L('l', 'p4', 'p1'),
    ],
    constraints: [],
  };
}

function applied(m: EditModel, edit: SketchEdit): EditModel {
  const gone = new Set(edit.removeIds);
  return {
    entities: [...m.entities.filter((e) => !gone.has(e.id)), ...edit.addEntities],
    constraints: [...m.constraints.filter((c) => !gone.has(c.id)), ...edit.addConstraints],
  };
}

function expectEdit(o: ReturnType<typeof planCorners>): SketchEdit {
  if ('error' in o) throw new Error(`expected an edit, got: ${o.error}`);
  return o;
}

function pointOf(m: EditModel, id: string): { x: number; y: number } {
  const e = m.entities.find((x) => x.id === id);
  if (!e || e.kind !== 'point') throw new Error(`no point ${id}`);
  return e;
}

describe('fillet at a right-angle corner', () => {
  it('a radius of 5 at the corner (40,0): the cut points are 5 mm along each side, and the arc is centred at (35,5)', () => {
    const m = square();
    const edit = expectEdit(planCorners(resolveSketch(m.entities), m, [{ a: 'b', b: 'r' }], { kind: 'fillet', mm: 5 }, createIdSource(50)));
    const after = applied(m, edit);
    const arcs = after.entities.filter((e) => e.kind === 'arc');
    expect(arcs).toHaveLength(1);
    const arc = arcs[0]!;
    if (arc.kind !== 'arc') return;
    const c = pointOf(after, arc.center);
    expect(c.x).toBeCloseTo(35, 6);
    expect(c.y).toBeCloseTo(5, 6);
    const s = pointOf(after, arc.start);
    const e = pointOf(after, arc.end);
    // Both ends are on the circle of radius 5 about the centre, and they are the two cut points.
    expect(Math.hypot(s.x - c.x, s.y - c.y)).toBeCloseTo(5, 6);
    expect(Math.hypot(e.x - c.x, e.y - c.y)).toBeCloseTo(5, 6);
    const ends = [`${s.x.toFixed(6)},${s.y.toFixed(6)}`, `${e.x.toFixed(6)},${e.y.toFixed(6)}`].sort();
    expect(ends).toEqual(['35.000000,0.000000', '40.000000,5.000000'].sort());
    // The sides are cut back: the bottom now ends at x=35, and the right side starts at y=5.
    const bottom = after.entities.find((x) => x.id === 'b');
    const right = after.entities.find((x) => x.id === 'r');
    expect(bottom && bottom.kind === 'line' ? [pointOf(after, bottom.start).x, pointOf(after, bottom.end).x].map((v) => Math.round(v * 1e6) / 1e6).sort((p, q) => p - q) : []).toEqual([0, 35]);
    expect(right && right.kind === 'line' ? [pointOf(after, right.start).y, pointOf(after, right.end).y].map((v) => Math.round(v * 1e6) / 1e6).sort((p, q) => p - q) : []).toEqual([5, 40]);
  });

  it('the arc is tangent to both sides, and the radius is a size on the arc', () => {
    const m = square();
    const edit = expectEdit(planCorners(resolveSketch(m.entities), m, [{ a: 'b', b: 'r' }], { kind: 'fillet', mm: 5 }, createIdSource(50)));
    const arc = edit.addEntities.find((e) => e.kind === 'arc')!;
    const tangents = edit.addConstraints.filter((c) => c.constraint.kind === 'tangent');
    expect(tangents.map((c) => (c.constraint as { b: string }).b).sort()).toEqual(['b', 'r']);
    const radius = edit.addConstraints.find((c) => c.constraint.kind === 'radius') as SketchConstraint | undefined;
    expect(radius && radius.constraint.kind === 'radius' ? radius.constraint.entity : null).toBe(arc.id);
    expect(radius && radius.constraint.kind === 'radius' ? radius.constraint.value.expr : null).toBe('5 mm');
  });

  it('two corners in one go share one radius: the second arc is equal to the first', () => {
    const m = square();
    const edit = expectEdit(planCorners(resolveSketch(m.entities), m, [{ a: 'b', b: 'r' }, { a: 't', b: 'l' }], { kind: 'fillet', mm: 5 }, createIdSource(50)));
    expect(edit.addEntities.filter((e) => e.kind === 'arc')).toHaveLength(2);
    expect(edit.addConstraints.filter((c) => c.constraint.kind === 'radius')).toHaveLength(1);
    expect(edit.addConstraints.filter((c) => c.constraint.kind === 'equal')).toHaveLength(1);
  });

  it('a radius too large for the sides is refused, with the largest that fits', () => {
    const m = square();
    const out = planCorners(resolveSketch(m.entities), m, [{ a: 'b', b: 'r' }], { kind: 'fillet', mm: 45 }, createIdSource(50));
    expect('error' in out && out.error).toContain('does not fit');
    expect('error' in out && out.error).toContain('40 mm');
  });

  it('two lines that do not meet are refused', () => {
    const m: EditModel = { entities: [P('p1', 0, 0), P('p2', 40, 0), L('b', 'p1', 'p2'), P('p3', 0, 10), P('p4', 40, 10), L('u', 'p3', 'p4')], constraints: [] };
    const out = planCorners(resolveSketch(m.entities), m, [{ a: 'b', b: 'u' }], { kind: 'fillet', mm: 2 }, createIdSource(50));
    expect('error' in out && out.error).toContain('do not meet');
  });
});

describe('chamfer at a right-angle corner', () => {
  it('a chamfer of length 5*sqrt(2) cuts 5 mm along each side, and the new line joins the cut points', () => {
    const m = square();
    const edit = expectEdit(planCorners(resolveSketch(m.entities), m, [{ a: 'b', b: 'r' }], { kind: 'chamfer', mm: 5 * Math.SQRT2 }, createIdSource(50)));
    const after = applied(m, edit);
    const line = after.entities.find((e) => e.kind === 'line' && e.id.startsWith('l') && e.id !== 'l') as { start: string; end: string } | undefined;
    expect(line).toBeDefined();
    const s = pointOf(after, line!.start);
    const e = pointOf(after, line!.end);
    const xs = [s.x, e.x].sort((p, q) => p - q);
    const ys = [s.y, e.y].sort((p, q) => p - q);
    expect(xs[0]).toBeCloseTo(35, 6);
    expect(xs[1]).toBeCloseTo(40, 6);
    expect(ys[0]).toBeCloseTo(0, 6);
    expect(ys[1]).toBeCloseTo(5, 6);
    expect(edit.addConstraints.some((c) => c.constraint.kind === 'distance')).toBe(true);
  });
});

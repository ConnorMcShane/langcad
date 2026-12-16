import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { createIdSource, type SketchConstraint, type SketchEdit, type SketchEntity } from '../model/types';
import { planExtend, extendPreview } from './extend';
import type { EditModel } from './rebuild';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, start: string, end: string): SketchEntity => ({ id, kind: 'line', start, end });
const C = (id: string, center: string, radius: number): SketchEntity => ({ id, kind: 'circle', center, radius });
const A = (id: string, center: string, start: string, end: string): SketchEntity => ({ id, kind: 'arc', center, start, end });

function model(entities: SketchEntity[], constraints: SketchConstraint[] = []): EditModel {
  return { entities, constraints };
}

function applied(m: EditModel, edit: SketchEdit): EditModel {
  const gone = new Set(edit.removeIds);
  return {
    entities: [...m.entities.filter((e) => !gone.has(e.id)), ...edit.addEntities],
    constraints: [...m.constraints.filter((c) => !gone.has(c.id)), ...edit.addConstraints],
  };
}

/** Curves after an edit, keyed by their entity id. */
function curvesOf(m: EditModel) {
  return resolveSketch(m.entities).curves;
}

function expectEdit(result: ReturnType<typeof planExtend>): SketchEdit {
  if ('error' in result) throw new Error(`expected an edit, got: ${result.error}`);
  return result;
}

const at = (x: number, y: number) => ({ x, y });

describe('extend', () => {
  // A line from (0,0) to (4,0), and a wall at x=10.
  const base = model([P('p1', 0, 0), P('p2', 4, 0), L('l1', 'p1', 'p2'), P('p3', 10, -5), P('p4', 10, 5), L('wall', 'p3', 'p4')]);

  it('moves the end nearest the pick to the next curve it meets', () => {
    const edit = expectEdit(planExtend(resolveSketch(base.entities), base, 'l1', at(3.5, 0), createIdSource(50)));
    const c = curvesOf(applied(base, edit)).find((x) => x.entityId === 'l1')!.curve;
    expect(c.kind === 'line' && c.b.x).toBeCloseTo(10);
    expect(c.kind === 'line' && c.a).toEqual({ x: 0, y: 0 });
  });

  it('an extended end that lands exactly on another end is joined by one coincident relation', () => {
    // The wall now starts at (10,0), exactly where l1 is extended to.
    const m = model([P('p1', 0, 0), P('p2', 4, 0), L('l1', 'p1', 'p2'), P('p3', 10, 0), P('p4', 10, 5), L('wall', 'p3', 'p4')]);
    const edit = expectEdit(planExtend(resolveSketch(m.entities), m, 'l1', at(3.5, 0), createIdSource(50)));
    const joins = edit.addConstraints.filter((c) => c.constraint.kind === 'coincident');
    expect(joins).toHaveLength(1);
    const after = applied(m, edit);
    expect(after.constraints.filter((c) => c.constraint.kind === 'coincident')).toHaveLength(1);
  });

  it('an extended end that lands in the middle of a curve adds no coincident relation', () => {
    const edit = expectEdit(planExtend(resolveSketch(base.entities), base, 'l1', at(3.5, 0), createIdSource(50)));
    expect(edit.addConstraints.filter((c) => c.constraint.kind === 'coincident')).toHaveLength(0);
  });

  it('extends the start when the pick is on the start', () => {
    const m = model([P('p1', 0, 0), P('p2', 4, 0), L('l1', 'p1', 'p2'), P('p3', -5, -5), P('p4', -5, 5), L('wall', 'p3', 'p4')]);
    const edit = expectEdit(planExtend(resolveSketch(m.entities), m, 'l1', at(0.5, 0), createIdSource(50)));
    const c = curvesOf(applied(m, edit)).find((x) => x.entityId === 'l1')!.curve;
    expect(c.kind === 'line' && c.a.x).toBeCloseTo(-5);
  });

  it('with nothing beyond the end, it says so', () => {
    const m = model([P('p1', 0, 0), P('p2', 4, 0), L('l1', 'p1', 'p2')]);
    const result = planExtend(resolveSketch(m.entities), m, 'l1', at(3.5, 0), createIdSource(50));
    expect('error' in result && result.error).toMatch(/Nothing lies beyond/);
  });

  it('a circle has no end: the reason is given', () => {
    const m = model([P('o', 0, 0), C('c1', 'o', 5)]);
    const result = planExtend(resolveSketch(m.entities), m, 'c1', at(5, 0), createIdSource(50));
    expect('error' in result && result.error).toMatch(/circle has no end/);
  });

  it('an arc is extended along its circle, keeping its centre and radius', () => {
    // Arc from 0 to 1 rad about the origin; a radial line at 2 rad meets the circle there.
    const m = model([
      P('o', 0, 0),
      { id: 'as', kind: 'point', x: 5, y: 0 },
      { id: 'ae', kind: 'point', x: 5 * Math.cos(1), y: 5 * Math.sin(1) },
      A('a1', 'o', 'as', 'ae'),
      P('r1', 0, 0),
      { id: 'r2', kind: 'point', x: 7.5 * Math.cos(2), y: 7.5 * Math.sin(2) },
      L('radial', 'r1', 'r2'),
    ]);
    const edit = expectEdit(planExtend(resolveSketch(m.entities), m, 'a1', at(5 * Math.cos(0.9), 5 * Math.sin(0.9)), createIdSource(50)));
    const c = curvesOf(applied(m, edit)).find((x) => x.entityId === 'a1')!.curve;
    expect(c.kind).toBe('arc');
    if (c.kind !== 'arc') return;
    expect(c.c).toEqual({ x: 0, y: 0 });
    expect(c.r).toBeCloseTo(5);
    expect(c.a0 + c.sweep).toBeCloseTo(2, 6);
  });

  it('an extension that would close an arc into a circle is refused', () => {
    const m = model([
      P('o', 0, 0),
      { id: 'as', kind: 'point', x: 5, y: 0 },
      { id: 'ae', kind: 'point', x: 5 * Math.cos(3), y: 5 * Math.sin(3) },
      A('a1', 'o', 'as', 'ae'),
      P('r1', 0, 0),
      // A radial line just short of the arc's own start: extending the end round to it closes the arc into a circle.
      { id: 'r2', kind: 'point', x: 7.5 * Math.cos(2 * Math.PI - 1e-7), y: 7.5 * Math.sin(2 * Math.PI - 1e-7) },
      L('radial', 'r1', 'r2'),
    ]);
    const result = planExtend(resolveSketch(m.entities), m, 'a1', at(5 * Math.cos(2.9), 5 * Math.sin(2.9)), createIdSource(50));
    expect('error' in result && result.error).toMatch(/full circle/);
  });

  it('the preview is the added piece and its end', () => {
    const p = extendPreview(resolveSketch(base.entities), 'l1', at(3.5, 0));
    expect(p).not.toBeNull();
    expect(p!.hit.x).toBeCloseTo(10);
    expect(p!.piece.kind === 'line' && p!.piece.a.x).toBeCloseTo(4);
  });
});

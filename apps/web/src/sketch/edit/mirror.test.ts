// Mirror (P3-04d). Each expectation is worked out by hand in its comment: the axis is the line from (0,0) to (0,10), the
// y axis, so a point (x, y) mirrors to (-x, y).
import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { createIdSource, type SketchConstraint, type SketchEntity } from '../model/types';
import { planMirror, reflectAcross } from './mirror';

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, start: string, end: string): SketchEntity => ({ id, kind: 'line', start, end });

/** The y axis (line axis from (0,0) to (0,10)) and a 4 by 2 box to its right: from (2,0) to (6,2). */
function scene(): SketchEntity[] {
  return [
    P('ax0', 0, 0),
    P('ax1', 0, 10),
    L('axis', 'ax0', 'ax1'),
    P('b0', 2, 0),
    P('b1', 6, 0),
    P('b2', 6, 2),
    P('b3', 2, 2),
    L('l1', 'b0', 'b1'),
    L('l2', 'b1', 'b2'),
    L('l3', 'b2', 'b3'),
    L('l4', 'b3', 'b0'),
  ];
}

function plan(entities: readonly SketchEntity[], picks: string[], axis: string, constraints: readonly SketchConstraint[] = []) {
  const res = planMirror({ sketch: resolveSketch(entities), entities, constraints, picks, axis, ids: createIdSource(100) });
  if ('error' in res) throw new Error(res.error);
  return res;
}

const pointOf = (entities: readonly SketchEntity[], id: string) => entities.find((e) => e.id === id) as Extract<SketchEntity, { kind: 'point' }>;

describe('reflectAcross', () => {
  it('reflects a point across the y axis: (3,4) goes to (-3,4)', () => {
    expect(reflectAcross({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 10 })).toEqual({ x: -3, y: 4 });
  });
  it('reflects across a diagonal: (2,0) across y = x goes to (0,2)', () => {
    const r = reflectAcross({ x: 2, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 5 });
    expect(r.x).toBeCloseTo(0, 9);
    expect(r.y).toBeCloseTo(2, 9);
  });
});

describe('planMirror', () => {
  it('copies a picked line: the copy points are the reflections (-2,0), (-6,0), and the copy line is new', () => {
    const entities = scene();
    const { batch } = plan(entities, ['l1'], 'axis');
    const pts = batch.entities.filter((e) => e.kind === 'point') as Extract<SketchEntity, { kind: 'point' }>[];
    expect(pts.map((p) => [p.x, p.y])).toEqual([
      [-2, 0],
      [-6, 0],
    ]);
    const line = batch.entities.find((e) => e.kind === 'line')!;
    expect(line.kind === 'line' && line.start).toBe(pts[0]!.id);
    expect(line.kind === 'line' && line.end).toBe(pts[1]!.id);
  });

  it('relates each copied point to its original by a symmetric relation about the axis', () => {
    const entities = scene();
    const { batch } = plan(entities, ['l1'], 'axis');
    const syms = batch.constraints.map((c) => c.constraint).filter((c) => c.kind === 'symmetric');
    expect(syms).toHaveLength(2);
    expect(syms[0]).toMatchObject({ kind: 'symmetric', a: { entity: 'b0', point: 'self' }, about: 'axis' });
  });

  it('a joint between two copied points is copied as a joint between the copies: a corner shared by two picked lines stays one corner', () => {
    // Two lines whose ends are separate points, joined by a coincident relation (as the rectangle tool makes them).
    const entities = [...scene(), P('ja', 2, 0), P('jb', 2, 0), L('ja1', 'ja', 'b1'), L('jb1', 'jb', 'b3')];
    const joins: SketchConstraint[] = [{ id: 'kj', enabled: true, constraint: { kind: 'coincident', a: { entity: 'ja', point: 'self' }, b: { entity: 'jb', point: 'self' } } }];
    const { batch } = plan(entities, ['ja1', 'jb1'], 'axis', joins);
    const copyJoins = batch.constraints.filter((c) => c.constraint.kind === 'coincident');
    expect(copyJoins).toHaveLength(1);
  });

  it('a point on the axis is joined to its copy, not made symmetric (its copy is itself)', () => {
    const entities = [...scene(), P('onax', 0, 5), L('ln', 'onax', 'b0')];
    const { batch } = plan(entities, ['ln'], 'axis');
    const kinds = batch.constraints.map((c) => c.constraint.kind);
    expect(kinds).toContain('coincident');
    const coincident = batch.constraints.find((c) => c.constraint.kind === 'coincident')!;
    expect(coincident.constraint).toMatchObject({ a: { entity: 'onax' } });
  });

  it('a circle copy is mirrored about its centre and equal in radius to the original', () => {
    const entities = [...scene(), P('cc', 4, 5), { id: 'cir', kind: 'circle' as const, center: 'cc', radius: 2 }];
    const { batch } = plan(entities, ['cir'], 'axis');
    const c = batch.entities.find((e) => e.kind === 'circle')!;
    expect(c.kind === 'circle' && c.radius).toBe(2);
    const centre = batch.entities.find((e) => e.kind === 'point') as Extract<SketchEntity, { kind: 'point' }>;
    expect([centre.x, centre.y]).toEqual([-4, 5]);
    expect(batch.constraints.some((k) => k.constraint.kind === 'equal')).toBe(true);
  });

  it('an arc copy runs counter-clockwise from the mirror of the original end: an arc from (2,0) to (0,2) about (0,0) mirrors to start (0,2), end (-2,0)', () => {
    // The arc from (2,0) counter-clockwise to (0,2), centre (0,0), radius 2: the quarter in the first quadrant.
    // Its mirror is the quarter in the second quadrant, from (0,2) counter-clockwise to (-2,0).
    const entities = [...scene(), P('ac', 0, 0), P('as', 2, 0), P('ae', 0, 2), { id: 'arc', kind: 'arc' as const, center: 'ac', start: 'as', end: 'ae' }];
    const { batch, curves } = plan(entities, ['arc'], 'axis');
    const arc = batch.entities.find((e) => e.kind === 'arc')!;
    expect(arc.kind === 'arc' && pointOf(batch.entities, arc.start).x).toBeCloseTo(0, 9);
    expect(arc.kind === 'arc' && pointOf(batch.entities, arc.start).y).toBeCloseTo(2, 9);
    expect(arc.kind === 'arc' && pointOf(batch.entities, arc.end).x).toBeCloseTo(-2, 9);
    const a = curves.find((c) => c.kind === 'arc')!;
    expect(a.kind === 'arc' && a.sweep).toBeCloseTo(Math.PI / 2, 9);
  });

  it('a point picked alone is copied and related, and nothing else is made', () => {
    const { batch, points } = plan(scene(), ['b2'], 'axis');
    expect(batch.entities).toHaveLength(1);
    expect(points).toEqual([{ x: -6, y: 2 }]);
  });

  it('shared points are copied once: two picked lines meeting at b1 make three copy points', () => {
    const { batch } = plan(scene(), ['l1', 'l2'], 'axis');
    expect(batch.entities.filter((e) => e.kind === 'point')).toHaveLength(3);
  });

  it('refuses with a sentence: no axis, an axis that is picked, nothing picked, a spline', () => {
    const entities = scene();
    const sketch = resolveSketch(entities);
    const ids = createIdSource(100);
    expect(planMirror({ sketch, entities, constraints: [], picks: ['l1'], axis: 'b0', ids })).toEqual({ error: 'Click a line to mirror about.' });
    expect(planMirror({ sketch, entities, constraints: [], picks: ['axis'], axis: 'axis', ids })).toEqual({ error: 'The mirror line cannot be one of the things mirrored.' });
    expect(planMirror({ sketch, entities, constraints: [], picks: [], axis: 'axis', ids })).toEqual({ error: 'Pick the geometry to mirror first, then press Enter.' });
    const withSpline = [...entities, { id: 'sp', kind: 'spline' as const, controlPoints: ['b0', 'b1'] }];
    expect(planMirror({ sketch: resolveSketch(withSpline), entities: withSpline, constraints: [], picks: ['sp'], axis: 'axis', ids })).toEqual({ error: 'Mirror does not copy splines yet.' });
  });

  it('a mirror line with no length is refused', () => {
    const entities = [P('z0', 0, 0), P('z1', 0, 0), L('zero', 'z0', 'z1'), ...scene()];
    const sketch = resolveSketch(entities);
    expect(planMirror({ sketch, entities, constraints: [], picks: ['l1'], axis: 'zero', ids: createIdSource(100) })).toEqual({ error: 'The mirror line has no length.' });
  });
});

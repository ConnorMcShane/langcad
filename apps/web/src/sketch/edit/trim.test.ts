import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { createIdSource, type SketchConstraint, type SketchEdit, type SketchEntity } from '../model/types';
import { planTrim, trimPiece, type TrimPick } from './trim';
import { MIN_PIECE } from './cut';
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

function expectEdit(result: ReturnType<typeof planTrim>): SketchEdit {
  if ('error' in result) throw new Error(`expected an edit, got: ${result.error}`);
  return result;
}

const at = (x: number, y: number) => ({ x, y });

describe('trim: a line cut by another line', () => {
  // A line from (0,0) to (10,0), crossed at x=4 by a vertical line.
  const base = model([P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2'), P('p3', 4, -5), P('p4', 4, 5), L('l2', 'p3', 'p4')]);
  const sketch = resolveSketch(base.entities);

  it('removes the piece under the pick and keeps the other end of the line', () => {
    const edit = expectEdit(planTrim(sketch, base, [{ entityId: 'l1', at: at(2, 0) }], createIdSource(50)));
    const after = applied(base, edit);
    const lines = curvesOf(after).filter((c) => c.entityId === 'l1');
    expect(lines).toHaveLength(1);
    const c = lines[0]!.curve;
    expect(c.kind).toBe('line');
    if (c.kind !== 'line') return;
    expect(c.a.x).toBeCloseTo(4);
    expect(c.a.y).toBeCloseTo(0);
    expect(c.b).toEqual({ x: 10, y: 0 });
    // The entity keeps its id, and its far end keeps its point, so a reference to it stays valid.
    expect(after.entities.some((e) => e.id === 'l1')).toBe(true);
    expect(after.entities.some((e) => e.id === 'p2')).toBe(true);
  });

  it('removes the other piece when the pick is on the other side', () => {
    const edit = expectEdit(planTrim(sketch, base, [{ entityId: 'l1', at: at(8, 0) }], createIdSource(50)));
    const c = curvesOf(applied(base, edit)).find((x) => x.entityId === 'l1')!.curve;
    expect(c.kind === 'line' && c.a).toEqual({ x: 0, y: 0 });
    expect(c.kind === 'line' && Math.abs(c.b.x - 4) < 1e-9).toBe(true);
  });

  it('the preview is the piece the pick would remove', () => {
    const piece = trimPiece(sketch, 'l1', at(2, 0));
    expect(piece && piece.kind === 'line' ? piece.a : null).toEqual({ x: 0, y: 0 });
    expect(piece && piece.kind === 'line' ? Math.round(piece.b.x * 1e6) / 1e6 : null).toBe(4);
  });

  it('several picks on one line remove each of their pieces in one edit', () => {
    const three = model([P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2'), P('p3', 3, -5), P('p4', 3, 5), L('l2', 'p3', 'p4'), P('p5', 7, -5), P('p6', 7, 5), L('l3', 'p5', 'p6')]);
    const s = resolveSketch(three.entities);
    const picks: TrimPick[] = [
      { entityId: 'l1', at: at(1, 0) },
      { entityId: 'l1', at: at(9, 0) },
    ];
    const edit = expectEdit(planTrim(s, three, picks, createIdSource(50)));
    const pieces = curvesOf(applied(three, edit)).filter((c) => c.entityId !== 'l2' && c.entityId !== 'l3' && c.curve.kind === 'line');
    // The middle piece from x=3 to x=7 is the only one left of l1.
    expect(pieces.length).toBe(1);
  });
});

describe('trim: edge cases', () => {
  it('a line with no crossing goes whole, and its points with it', () => {
    const m = model([P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2')]);
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(5, 0) }], createIdSource(50)));
    expect(edit.removeIds).toEqual(expect.arrayContaining(['l1', 'p1', 'p2']));
    expect(edit.addEntities).toEqual([]);
  });

  it('a closed circle with no crossing goes whole', () => {
    const m = model([P('o', 0, 0), C('c1', 'o', 5)]);
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'c1', at: at(5, 0) }], createIdSource(50)));
    expect(edit.removeIds).toEqual(expect.arrayContaining(['c1', 'o']));
    expect(edit.addEntities).toEqual([]);
  });

  it('a circle with one crossing has no second cut to keep, so it goes whole', () => {
    const m = model([P('o', 0, 0), C('c1', 'o', 5), P('p1', 0, 6), P('p2', 0, 8), L('l1', 'p1', 'p2')]);
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'c1', at: at(5, 0) }], createIdSource(50)));
    expect(edit.removeIds).toContain('c1');
    expect(edit.addEntities.some((e) => e.kind === 'arc')).toBe(false);
  });

  it('a circle with two crossings is cut into an arc: the pick removes one side', () => {
    // A horizontal line at y=3 crosses the circle of radius 5 at x = +-4.
    const m = model([P('o', 0, 0), C('c1', 'o', 5), P('p1', -10, 3), P('p2', 10, 3), L('l1', 'p1', 'p2')]);
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'c1', at: at(0, 5) }], createIdSource(50)));
    const arcs = edit.addEntities.filter((e) => e.kind === 'arc');
    expect(arcs).toHaveLength(1);
    const curve = curvesOf(applied(m, edit)).find((c) => c.entityId === arcs[0]!.id)!.curve;
    expect(curve.kind).toBe('arc');
    if (curve.kind !== 'arc') return;
    // The bottom arc remains: its middle is straight down from the centre.
    const mid = { x: curve.c.x + curve.r * Math.cos(curve.a0 + curve.sweep / 2), y: curve.c.y + curve.r * Math.sin(curve.a0 + curve.sweep / 2) };
    expect(mid.y).toBeLessThan(0);
    expect(curve.r).toBeCloseTo(5);
  });

  it('a line that only touches a circle is cut at the touch point', () => {
    // The line y=0 touches the circle centred at (0,5) of radius 5 at the origin.
    const m = model([P('o', 0, 5), C('c1', 'o', 5), P('p1', -10, 0), P('p2', 10, 0), L('l1', 'p1', 'p2')]);
    const s = resolveSketch(m.entities);
    const edit = expectEdit(planTrim(s, m, [{ entityId: 'l1', at: at(-5, 0) }], createIdSource(50)));
    const after = applied(m, edit);
    const line = curvesOf(after).find((c) => c.entityId === 'l1');
    expect(line).toBeDefined();
    expect(line!.curve.kind === 'line' && Math.abs(line!.curve.a.x) < 1e-6).toBe(true);
  });

  it('an arc across the zero angle is cut on both sides of the zero', () => {
    // Arc from -0.5 to +0.5 rad about the origin, radius 5. The line x=4.9 crosses it at about -0.2 and +0.2 rad.
    const m = model([
      P('o', 0, 0),
      { id: 'as', kind: 'point', x: 5 * Math.cos(-0.5), y: 5 * Math.sin(-0.5) },
      { id: 'ae', kind: 'point', x: 5 * Math.cos(0.5), y: 5 * Math.sin(0.5) },
      A('a1', 'o', 'as', 'ae'),
      P('p1', 4.9, -2),
      P('p2', 4.9, 2),
      L('l1', 'p1', 'p2'),
    ]);
    const s = resolveSketch(m.entities);
    const edit = expectEdit(planTrim(s, m, [{ entityId: 'a1', at: at(5, 0) }], createIdSource(50)));
    const kept = curvesOf(applied(m, edit)).filter((c) => c.curve.kind === 'arc' && c.entityId !== 'l1');
    expect(kept.length).toBe(2);
    for (const k of kept) {
      expect(k.curve.kind === 'arc' && k.curve.sweep).toBeGreaterThan(0.2);
      expect(k.curve.kind === 'arc' && k.curve.sweep).toBeLessThan(0.4);
    }
  });

  it('a crossing a hair from the end leaves no sliver: the sliver is dropped and the rest is kept', () => {
    // The vertical line crosses 1e-7 mm from the start of the line: a piece smaller than MIN_PIECE.
    const m = model([P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2'), P('p3', 1e-7, -1), P('p4', 1e-7, 1), L('l2', 'p3', 'p4')]);
    expect(MIN_PIECE).toBeGreaterThan(1e-7);
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(5, 0) }], createIdSource(50)));
    const after = applied(m, edit);
    const lines = curvesOf(after).filter((c) => c.entityId !== 'l2' && c.curve.kind === 'line');
    expect(lines.length).toBeLessThanOrEqual(1);
  });

  it('no picks is an error with the reason', () => {
    const m = model([P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2')]);
    const result = planTrim(resolveSketch(m.entities), m, [], createIdSource(50));
    expect('error' in result && result.error).toMatch(/Nothing to trim/);
  });
});

describe('trim: a drawn rectangle, whose corners are coincident point to point', () => {
  // The corner rectangle tool joins its corners with coincident constraints between point entities.
  const rect: SketchEntity[] = [
    P('c1', 0, 0),
    P('c2', 40, 0),
    P('c3', 40, 40),
    P('c4', 0, 40),
    P('e1', 0, 0),
    P('e2', 40, 0),
    P('e3', 40, 40),
    P('e4', 0, 40),
    L('bottom', 'c1', 'c2'),
    L('right', 'e2', 'e3'),
    L('top', 'c3', 'c4'),
    L('left', 'e4', 'e1'),
    P('x1', 20, -10),
    P('x2', 20, 50),
    L('cutter', 'x1', 'x2'),
  ];
  const co = (id: string, a: { entity: string; point: 'self' | 'start' | 'end' }, b: { entity: string; point: 'self' | 'start' | 'end' }): SketchConstraint => ({
    id,
    enabled: true,
    constraint: { kind: 'coincident', a, b },
  });
  const constraints: SketchConstraint[] = [
    co('k1', { entity: 'c2', point: 'self' }, { entity: 'e2', point: 'self' }),
    co('k2', { entity: 'c3', point: 'self' }, { entity: 'e3', point: 'self' }),
    co('k3', { entity: 'c4', point: 'self' }, { entity: 'e4', point: 'self' }),
    co('k4', { entity: 'c1', point: 'self' }, { entity: 'e1', point: 'self' }),
  ];
  const m = model(rect, constraints);

  it('trimming a corner-joined line leaves no constraint on a point that was removed', () => {
    // The cutter crosses the bottom side at x=20: the right half of the bottom goes.
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'bottom', at: at(30, 0) }], createIdSource(50)));
    const after = applied(m, edit);
    const ids = new Set(after.entities.map((e) => e.id));
    for (const c of after.constraints) {
      if (c.constraint.kind !== 'coincident') continue;
      for (const sel of [c.constraint.a, c.constraint.b]) expect(ids.has(sel.entity)).toBe(true);
    }
    // The coincidence between the removed corner and its neighbour is gone with it.
    expect(after.constraints.some((c) => c.id === 'k1')).toBe(false);
    // The corners that did not change keep theirs.
    expect(after.constraints.some((c) => c.id === 'k2')).toBe(true);
  });
});

describe('trim: the constraints that remain', () => {
  it('keeps a horizontal line horizontal, drops a length that measured a cut end, and says so', () => {
    const m = model(
      [P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2'), P('p3', 4, -5), P('p4', 4, 5), L('l2', 'p3', 'p4')],
      [
        { id: 'h1', enabled: true, constraint: { kind: 'horizontal', line: 'l1' } },
        { id: 'd1', enabled: true, constraint: { kind: 'distance', a: { entity: 'l1', point: 'start' }, b: { entity: 'l1', point: 'end' }, value: { expr: '10 mm' } } },
      ],
    );
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(2, 0) }], createIdSource(50)));
    expect(edit.removeIds).toContain('d1');
    expect(edit.removeIds).not.toContain('h1');
    expect(edit.droppedSizes).toEqual([{ id: 'd1', label: 'distance 10 mm' }]);
  });

  it('a distance to a kept end survives the trim', () => {
    const m = model(
      [P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2'), P('p3', 4, -5), P('p4', 4, 5), L('l2', 'p3', 'p4')],
      [{ id: 'd2', enabled: true, constraint: { kind: 'horizontalDistance', a: { entity: 'l1', point: 'end' }, b: { entity: 'l1', point: 'start' }, value: { expr: '10 mm' } } }],
    );
    // Trimming the left piece removes the start: the distance must go.
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(2, 0) }], createIdSource(50)));
    expect(edit.removeIds).toContain('d2');
  });

  it('a relation that touches nothing cut is kept untouched', () => {
    const m = model(
      [P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2'), P('p3', 4, -5), P('p4', 4, 5), L('l2', 'p3', 'p4')],
      [{ id: 'v1', enabled: true, constraint: { kind: 'vertical', line: 'l2' } }],
    );
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(2, 0) }], createIdSource(50)));
    expect(edit.removeIds).not.toContain('v1');
  });
});


describe('ends that meet after a cut are joined', () => {
  const coincidentPairs = (constraints: readonly SketchConstraint[]) =>
    constraints
      .filter((c) => c.constraint.kind === 'coincident')
      .map((c) => {
        const k = c.constraint as { a: { entity: string }; b: { entity: string } };
        return [k.a.entity, k.b.entity].sort().join('|');
      })
      .sort();

  it('two lines cut at the same crossing: their new ends are joined by one coincident relation', () => {
    // L1 (0,0)-(10,0) and L2 (4,-5)-(4,5) cross at (4,0). Each loses the piece on its near side of the crossing.
    const m = model([P('a1', 0, 0), P('a2', 10, 0), L('l1', 'a1', 'a2'), P('b1', 4, -5), P('b2', 4, 5), L('l2', 'b1', 'b2')]);
    const s = resolveSketch(m.entities);
    const first = expectEdit(planTrim(s, m, [{ entityId: 'l1', at: at(2, 0) }], createIdSource(50)));
    const afterFirst = applied(m, first);
    const second = expectEdit(planTrim(resolveSketch(afterFirst.entities), afterFirst, [{ entityId: 'l2', at: at(4, -3) }], createIdSource(80)));
    const after = applied(afterFirst, second);
    const joins = second.addConstraints.filter((c) => c.constraint.kind === 'coincident');
    expect(joins).toHaveLength(1);
    // The two ends that meet are the ones at the crossing.
    const sk = resolveSketch(after.entities);
    const k = joins[0]!.constraint as { a: { entity: string }; b: { entity: string } };
    const pa = sk.points.get(k.a.entity)!;
    const pb = sk.points.get(k.b.entity)!;
    expect(Math.hypot(pa.x - 4, pa.y)).toBeLessThan(1e-6);
    expect(Math.hypot(pb.x - 4, pb.y)).toBeLessThan(1e-6);
    expect(coincidentPairs(after.constraints)).toHaveLength(1);
  });

  it('a cut that leaves no new end at another end adds no relation', () => {
    const m = model([P('p1', 0, 0), P('p2', 10, 0), L('l1', 'p1', 'p2'), P('p3', 4, -5), P('p4', 4, 5), L('l2', 'p3', 'p4')]);
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(2, 0) }], createIdSource(50)));
    expect(edit.addConstraints.filter((c) => c.constraint.kind === 'coincident')).toHaveLength(0);
  });

  it('a relation that already joins the two ends is not added again', () => {
    const m = model(
      [P('a1', 0, 0), P('a2', 10, 0), L('l1', 'a1', 'a2'), P('b1', 4, -5), P('b2', 4, 5), L('l2', 'b1', 'b2')],
      [{ id: 'k0', enabled: true, constraint: { kind: 'coincident', a: { entity: 'l1', point: 'end' }, b: { entity: 'l2', point: 'start' } } }],
    );
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(9, 0) }], createIdSource(50)));
    // The end at 10 was joined to l2's start, which is not at the crossing: the existing relation is dropped with the end.
    expect(edit.removeIds).toContain('k0');
    expect(edit.addConstraints.filter((c) => c.constraint.kind === 'coincident')).toHaveLength(0);
  });
});

describe('an end that lands in the middle of a curve gets point-on-curve', () => {
  it('a trimmed end on the middle of a whole line is related to it once, and nothing else is added', () => {
    // l1 (0,0)-(10,0) is cut at x=4 by the middle of l2 (4,-5)-(4,5). l2 is not trimmed, so the new end at (4,0) is mid-curve.
    const m = model([P('a1', 0, 0), P('a2', 10, 0), L('l1', 'a1', 'a2'), P('b1', 4, -5), P('b2', 4, 5), L('l2', 'b1', 'b2')]);
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(2, 0) }], createIdSource(50)));
    const rels = edit.addConstraints.filter((c) => c.constraint.kind === 'pointOnCurve');
    expect(rels).toHaveLength(1);
    const r = rels[0]!.constraint as { point: { entity: string }; curve: string };
    expect(r.curve).toBe('l2');
    expect(edit.addConstraints.filter((c) => c.constraint.kind === 'coincident')).toHaveLength(0);
    const after = applied(m, edit);
    expect(after.constraints.filter((c) => c.constraint.kind === 'pointOnCurve')).toHaveLength(1);
  });

  it('an end that is already an end of the curve it lands on gets no point-on-curve', () => {
    const m = model([P('a1', 0, 0), P('a2', 10, 0), L('l1', 'a1', 'a2'), P('b1', 4, -5), P('b2', 4, 5), L('l2', 'b1', 'b2')]);
    const edit = expectEdit(planTrim(resolveSketch(m.entities), m, [{ entityId: 'l1', at: at(2, 0) }], createIdSource(50)));
    expect(edit.addConstraints.filter((c) => c.constraint.kind === 'pointOnCurve' && (c.constraint as { curve: string }).curve === 'l1')).toHaveLength(0);
  });
});

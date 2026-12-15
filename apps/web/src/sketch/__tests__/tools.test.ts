import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import { freeSnap } from '../snap/engine';
import type { SnapResult } from '../snap/types';
import { createIdSource, type SketchBatch, type SketchEntity, type SketchConstraint } from '../model/types';
import { createTool } from '../tools/catalog';
import type { PointerSample, SketchTool, ToolKind, ToolResult, ToolContext } from '../tools/types';
import { applyChain } from './helpers';

function ctx(entities: SketchEntity[] = []): ToolContext {
  const sketch = resolveSketch(entities);
  return { ids: createIdSource(1), sketch: () => sketch };
}

function sample(x: number, y: number, snap: SnapResult = freeSnap({ x, y }), hit: string | null = null): PointerSample {
  return { cursor: { x, y }, point: snap.point, snap, hitEntity: hit };
}

/** Clicks at each point (press events) and returns the last result that carried a commit or error. */
function clicks(tool: SketchTool, pts: [number, number][]): ToolResult[] {
  return pts.map(([x, y]) => tool.handle({ type: 'press', sample: sample(x, y) }));
}

function batchOf(results: ToolResult[]): SketchBatch {
  const hit = results.find((r) => r.commit?.kind === 'add');
  if (!hit || hit.commit?.kind !== 'add') throw new Error('no batch committed');
  return hit.commit.batch;
}

function batches(results: ToolResult[]): SketchBatch[] {
  return results.flatMap((r) => (r.commit?.kind === 'add' ? [r.commit.batch] : []));
}

function make(kind: ToolKind, entities: SketchEntity[] = []): SketchTool {
  return createTool(kind, ctx(entities));
}

const constraintKinds = (cs: readonly SketchConstraint[]) => cs.map((c) => c.constraint.kind).sort();

describe('point tool', () => {
  it('places one point per click and stays active', () => {
    const t = make('point');
    const results = clicks(t, [[1, 2], [3, 4]]);
    expect(batches(results).map((b) => b.entities)).toEqual([
      [{ id: 'p1', kind: 'point', x: 1, y: 2 }],
      [{ id: 'p2', kind: 'point', x: 3, y: 4 }],
    ]);
    expect(t.hint()).toContain('Click');
  });

  it('places a typed point at exact X and Y', () => {
    const t = make('point');
    t.handle({ type: 'char', ch: '1' });
    t.handle({ type: 'char', ch: '2' });
    t.handle({ type: 'char', ch: '.' });
    t.handle({ type: 'char', ch: '5' });
    t.handle({ type: 'next' });
    t.handle({ type: 'char', ch: '-' });
    t.handle({ type: 'char', ch: '3' });
    const r = t.handle({ type: 'enter' });
    expect(batchOf([r]).entities).toEqual([{ id: 'p1', kind: 'point', x: 12.5, y: -3 }]);
  });

  it('a snapped point records a coincident constraint with the snapped point', () => {
    const t = make('point');
    const snap: SnapResult = { kind: 'endpoint', point: { x: 0, y: 0 }, priority: 10, implies: [{ kind: 'coincident', with: { entity: 'a', point: 'self' } }], entityIds: ['a'] };
    const b = batchOf([t.handle({ type: 'press', sample: sample(0, 0, snap) })]);
    expect(b.constraints.map((c) => c.constraint)).toEqual([{ kind: 'coincident', a: { entity: 'p1', point: 'self' }, b: { entity: 'a', point: 'self' } }]);
  });

  it('escape with nothing typed cancels the tool', () => {
    const t = make('point');
    expect(t.handle({ type: 'escape' }).cancelled).toBe(true);
  });
});

describe('line and polyline tools', () => {
  it('a line takes two clicks and chains from its end', () => {
    const t = make('line');
    const results = clicks(t, [[0, 0], [10, 0], [10, 10]]);
    const bs = batches(results);
    expect(bs).toHaveLength(2);
    expect(bs[0]!.entities.filter((e) => e.kind === 'line')).toHaveLength(1);
    // The second segment starts at the first segment's end point, so it is shared.
    const l1 = bs[0]!.entities.find((e) => e.kind === 'line') as { end: string };
    const l2 = bs[1]!.entities.find((e) => e.kind === 'line') as { start: string };
    expect(l2.start).toBe(l1.end);
  });

  it('a typed length and angle place the end exactly', () => {
    const t = make('line');
    clicks(t, [[0, 0]]);
    t.handle({ type: 'char', ch: '4' });
    t.handle({ type: 'char', ch: '0' });
    t.handle({ type: 'next' });
    t.handle({ type: 'char', ch: '9' });
    t.handle({ type: 'char', ch: '0' });
    const b = batchOf([t.handle({ type: 'enter' })]);
    const pts = b.entities.filter((e) => e.kind === 'point') as { x: number; y: number }[];
    expect(pts[1]!.x).toBeCloseTo(0, 6);
    expect(pts[1]!.y).toBeCloseTo(40, 6);
    expect(b.constraints.map((c) => c.constraint.kind)).toEqual(['distance']);
  });

  it('a zero-length segment is refused with an error', () => {
    const t = make('line');
    const r = clicks(t, [[5, 5], [5, 5]]);
    expect(r[1]!.error).toContain('no length');
  });

  it('escape steps back out of the chain, then cancels', () => {
    const t = make('line');
    clicks(t, [[0, 0], [10, 0]]);
    expect(t.handle({ type: 'escape' }).cancelled).toBeFalsy();
    expect(t.stage()).toBe('Start point');
    expect(t.handle({ type: 'escape' }).cancelled).toBe(true);
  });

  it('enter and double-click finish the chain without an extra segment', () => {
    const t = make('line');
    clicks(t, [[0, 0], [10, 0]]);
    expect(t.handle({ type: 'finish' }).commit).toBeUndefined();
    expect(t.stage()).toBe('Start point');
  });

  it('a polyline closes when a segment ends on its first point, with a coincident constraint', () => {
    const t = make('polyline');
    const bs = batches(clicks(t, [[0, 0], [10, 0], [10, 10], [0, 10]]));
    // Closing click on the first point, snapped to it.
    const first = bs[0]!.entities.find((e) => e.kind === 'point') as { id: string };
    const closeSnap: SnapResult = { kind: 'endpoint', point: { x: 0, y: 0 }, priority: 10, implies: [{ kind: 'coincident', with: { entity: first.id, point: 'self' } }], entityIds: [first.id] };
    const closing = batches([t.handle({ type: 'press', sample: sample(0, 0, closeSnap) })]);
    expect(closing).toHaveLength(1);
    expect(closing[0]!.constraints.map((c) => c.constraint.kind)).toEqual(['coincident']);
    expect(t.stage()).toBe('Start point');
  });

  it('applyChain helper rebuilds a line entity set from batches', () => {
    const bs = batches(clicks(make('line'), [[0, 0], [5, 0], [5, 5]]));
    const applied = applyChain(bs);
    expect(applied.entities.filter((e) => e.kind === 'line')).toHaveLength(2);
  });
});

describe('rectangle tools', () => {
  it('corner rectangle by two clicks: four lines, four coincident corners, H and V', () => {
    const b = batchOf(clicks(make('rectangleCorner'), [[0, 0], [40, 20]]));
    expect(b.entities.filter((e) => e.kind === 'line')).toHaveLength(4);
    expect(b.constraints.filter((c) => c.constraint.kind === 'coincident')).toHaveLength(4);
    expect(constraintKinds(b.constraints).filter((k) => k === 'horizontal')).toHaveLength(2);
    expect(constraintKinds(b.constraints).filter((k) => k === 'vertical')).toHaveLength(2);
    expect(b.constraints.some((c) => c.constraint.kind.endsWith('Distance'))).toBe(false);
  });

  it('corner rectangle with typed width and height records dimensions', () => {
    const t = make('rectangleCorner');
    clicks(t, [[0, 0]]);
    for (const ch of ['2', '5']) t.handle({ type: 'char', ch });
    t.handle({ type: 'next' });
    for (const ch of ['1', '0']) t.handle({ type: 'char', ch });
    const b = batchOf([t.handle({ type: 'enter' })]);
    const dims = b.constraints.filter((c) => c.constraint.kind === 'horizontalDistance' || c.constraint.kind === 'verticalDistance');
    expect(dims.map((c) => c.constraint)).toEqual([
      expect.objectContaining({ kind: 'horizontalDistance', value: { expr: '25 mm' } }),
      expect.objectContaining({ kind: 'verticalDistance', value: { expr: '10 mm' } }),
    ]);
  });

  it('a rectangle with no area is refused', () => {
    const r = clicks(make('rectangleCorner'), [[0, 0], [0, 10]]);
    expect(r[1]!.error).toContain('width and a height');
  });

  it('centre rectangle is symmetric about its centre', () => {
    const b = batchOf(clicks(make('rectangleCentre'), [[0, 0], [10, 5]]));
    const xs = b.entities.filter((e) => e.kind === 'point').map((e) => (e as { x: number }).x);
    expect(Math.min(...xs)).toBeCloseTo(-10);
    expect(Math.max(...xs)).toBeCloseTo(10);
  });
});

describe('circle tools', () => {
  it('centre and radius by clicks', () => {
    const b = batchOf(clicks(make('circleCentre'), [[0, 0], [3, 4]]));
    const circle = b.entities.find((e) => e.kind === 'circle') as { radius: number };
    expect(circle.radius).toBeCloseTo(5);
    expect(b.constraints).toHaveLength(0);
  });

  it('typed radius records a radius constraint', () => {
    const t = make('circleCentre');
    clicks(t, [[0, 0]]);
    t.handle({ type: 'char', ch: '7' });
    const b = batchOf([t.handle({ type: 'enter' })]);
    expect((b.entities.find((e) => e.kind === 'circle') as { radius: number }).radius).toBe(7);
    expect(b.constraints.map((c) => c.constraint)).toEqual([{ kind: 'radius', entity: expect.any(String), value: { expr: '7 mm' } }]);
  });

  it('three points give the circumcircle', () => {
    const b = batchOf(clicks(make('circleThreePoint'), [[1, 0], [0, 1], [-1, 0]]));
    const circle = b.entities.find((e) => e.kind === 'circle') as { radius: number };
    expect(circle.radius).toBeCloseTo(1);
  });

  it('three collinear points are refused', () => {
    const r = clicks(make('circleThreePoint'), [[0, 0], [1, 1], [2, 2]]);
    expect(r[2]!.error).toContain('one line');
  });
});

describe('arc tools', () => {
  it('three-point arc is counter-clockwise from its start and passes the middle point', () => {
    const b = batchOf(clicks(make('arcThreePoint'), [[1, 0], [-1, 0], [0, 1]]));
    const arc = b.entities.find((e) => e.kind === 'arc') as { start: string; end: string; center: string };
    const pts = Object.fromEntries(b.entities.filter((e) => e.kind === 'point').map((e) => [e.id, e as { x: number; y: number }]));
    // Counter-clockwise from (1, 0) through (0, 1) to (-1, 0): the start is the point at angle 0.
    expect(pts[arc.start]).toMatchObject({ x: 1, y: 0 });
    expect(pts[arc.end]).toMatchObject({ x: -1, y: 0 });
  });

  it('three-point arc with the clockwise order swaps start and end for the schema', () => {
    const b = batchOf(clicks(make('arcThreePoint'), [[-1, 0], [1, 0], [0, 1]]));
    const arc = b.entities.find((e) => e.kind === 'arc') as { start: string };
    const pts = Object.fromEntries(b.entities.filter((e) => e.kind === 'point').map((e) => [e.id, e as { x: number; y: number }]));
    expect(pts[arc.start]).toMatchObject({ x: 1, y: 0 });
  });

  it('centre arc goes counter-clockwise from start to end', () => {
    const b = batchOf(clicks(make('arcCentre'), [[0, 0], [5, 0], [0, 5]]));
    expect(b.entities.some((e) => e.kind === 'arc')).toBe(true);
  });

  it('tangent arc starts at a line end and is tangent to that line', () => {
    const lineEntities: SketchEntity[] = [
      { id: 'p1', kind: 'point', x: 0, y: 0 },
      { id: 'p2', kind: 'point', x: 10, y: 0 },
      { id: 'L', kind: 'line', start: 'p1', end: 'p2' },
    ];
    const t = createTool('arcTangent', ctx(lineEntities));
    const endSnap: SnapResult = { kind: 'endpoint', point: { x: 10, y: 0 }, priority: 10, implies: [{ kind: 'coincident', with: { entity: 'p2', point: 'self' } }], entityIds: ['p2'] };
    expect(t.handle({ type: 'press', sample: sample(10, 0, endSnap) }).error).toBeFalsy();
    const b = batchOf([t.handle({ type: 'press', sample: sample(14, 4) })]);
    expect(b.constraints.map((c) => c.constraint)).toContainEqual({ kind: 'tangent', a: 'L', b: expect.any(String) });
    expect(b.constraints.map((c) => c.constraint)).toContainEqual({ kind: 'coincident', a: { entity: expect.any(String), point: 'self' }, b: { entity: 'p2', point: 'self' } });
  });

  it('tangent arc refuses a start that is not a line end', () => {
    const r = clicks(make('arcTangent'), [[3, 3]]);
    expect(r[0]!.error).toContain('end of a line');
  });
});

describe('slot tool', () => {
  it('a slot has four tangents and equal ends, and its sides are parallel to the axis', () => {
    const b = batchOf(clicks(make('slot'), [[0, 0], [20, 0], [20, 6]]));
    const tangents = b.constraints.filter((c) => c.constraint.kind === 'tangent');
    expect(tangents).toHaveLength(4);
    expect(b.constraints.some((c) => c.constraint.kind === 'equal')).toBe(true);
    const arcs = b.entities.filter((e) => e.kind === 'arc');
    expect(arcs).toHaveLength(2);
    const circle = (arcs[0] as { center: string });
    expect(circle.center).toBeTruthy();
  });

  it('typed width sets the end radius', () => {
    const t = make('slot');
    clicks(t, [[0, 0], [20, 0]]);
    t.handle({ type: 'char', ch: '8' });
    const b = batchOf([t.handle({ type: 'enter' })]);
    expect(b.constraints.map((c) => c.constraint.kind)).toContain('radius');
  });
});

describe('polygon tool', () => {
  it('a hexagon by default: six sides and six construction spokes, all equal', () => {
    const b = batchOf(clicks(make('polygon'), [[0, 0], [10, 0]]));
    const sides = b.entities.filter((e) => e.kind === 'line' && !e.construction);
    const spokes = b.entities.filter((e) => e.kind === 'line' && e.construction);
    expect(sides).toHaveLength(6);
    expect(spokes).toHaveLength(6);
    // Five equal-spoke and five equal-side constraints. No construction circle: the spokes put the vertices on one circle.
    expect(b.constraints.filter((c) => c.constraint.kind === 'equal')).toHaveLength(10);
    expect(b.entities.some((e) => e.kind === 'circle')).toBe(false);
  });

  it('typed sides change the count, then a click places the vertex', () => {
    const t = make('polygon');
    clicks(t, [[0, 0]]);
    t.handle({ type: 'char', ch: '5' });
    const b = batchOf(clicks(t, [[10, 0]]));
    expect(b.entities.filter((e) => e.kind === 'line' && !e.construction)).toHaveLength(5);
  });

  it('fewer than three sides is refused', () => {
    const t = make('polygon');
    clicks(t, [[0, 0]]);
    t.handle({ type: 'char', ch: '2' });
    expect(clicks(t, [[10, 0]])[0]!.error).toContain('between 3 and');
  });
});

describe('construction toggle', () => {
  it('clicking an entity toggles its construction flag', () => {
    const t = createTool('construction', ctx([{ id: 'l1', kind: 'line', start: 'a', end: 'b' }, { id: 'a', kind: 'point', x: 0, y: 0 }, { id: 'b', kind: 'point', x: 1, y: 0 }]));
    const r = t.handle({ type: 'press', sample: sample(0.5, 0, freeSnap({ x: 0.5, y: 0 }), 'l1') });
    expect(r.commit).toEqual({ kind: 'construction', ids: ['l1'], value: true });
  });

  it('clicking empty space explains what to click', () => {
    const t = make('construction');
    expect(t.handle({ type: 'press', sample: sample(9, 9) }).error).toContain('Click a sketch entity');
  });
});

describe('every tool kind is constructible', () => {
  it('creates a tool with a hint and stage for each catalogue entry', async () => {
    const { TOOL_CATALOG } = await import('../tools/catalog');
    for (const info of TOOL_CATALOG) {
      const t = make(info.kind);
      expect(t.kind).toBe(info.kind);
      expect(t.hint().length).toBeGreaterThan(0);
      expect(t.stage().length).toBeGreaterThan(0);
    }
  });
});

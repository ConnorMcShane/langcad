/** Regression tests for the P3-01 review: each one reproduces a reported defect. */
import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchBatch, type SketchEntity } from '../model/types';
import { createTool } from '../tools/catalog';
import { resolveSketch } from '../geometry/resolve';
import { arcEnd } from '../geometry/curves';
import { circumcentre } from '../geometry/vec2';
import type { SnapResult } from '../snap/types';

const frame = frameFromReferencePlane('plane-xy');
const inp = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({ cursor: { x, y }, tolerance: 0.5, suppress: false, hit: null, additive: false, ...extra });
const click = (s: SketchSession, x: number, y: number) => {
  s.pointerMove(inp(x, y));
  s.pointerDown(inp(x, y));
  s.pointerUp(inp(x, y));
};
const free: SnapResult = { kind: 'none', point: { x: 0, y: 0 }, priority: 100, implies: [], entityIds: [] };
const ptr = (x: number, y: number, snap: SnapResult = free) => ({ type: 'press' as const, sample: { cursor: { x, y }, point: { x, y }, snap, hitEntity: null } });
const ctx = () => ({ ids: createIdSource(1), sketch: () => resolveSketch([]) });
const kinds = (b: SketchBatch) => b.constraints.map((c) => c.constraint.kind);

describe('item 3: alignment only relates the segment to its own start', () => {
  it('does not add horizontal to a segment aligned with an unrelated point', () => {
    const host = new MemorySketchHost(frame, { entities: [{ id: 'p5', kind: 'point', x: 50, y: 20 }] });
    const s = new SketchSession(host, { ids: createIdSource(1) });
    s.setMode('line');
    click(s, 0, 0);
    s.pointerMove(inp(30, 20.1));
    expect(s.view().snap.kind).toBe('alignment');
    click(s, 30, 20.1);
    expect(host.snapshot().constraints.map((c) => c.constraint.kind)).not.toContain('horizontal');
  });

  it('adds horizontal when the segment is aligned with its own start', () => {
    const host = new MemorySketchHost(frame, { entities: [{ id: 'p5', kind: 'point', x: 50, y: 20 }] });
    const s = new SketchSession(host, { ids: createIdSource(1) });
    s.setMode('line');
    click(s, 0, 0);
    s.pointerMove(inp(30, 0.1));
    expect(s.view().snap.kind).toBe('alignment');
    click(s, 30, 0.1);
    expect(host.snapshot().constraints.map((c) => c.constraint.kind)).toContain('horizontal');
  });
});

describe('item 8: nearly collinear points are an error, not a huge circle', () => {
  it('rejects three points one pixel off a line', () => {
    const t = createTool('circleThreePoint', ctx());
    t.handle(ptr(0, 0));
    t.handle(ptr(50, 0.01));
    const r = t.handle(ptr(100, 0.0201));
    expect(r.commit).toBeUndefined();
    expect(r.error).toMatch(/one line/);
  });

  it('rejects an arc through nearly collinear points', () => {
    const t = createTool('arcThreePoint', ctx());
    t.handle(ptr(0, 0));
    t.handle(ptr(100, 0));
    const r = t.handle(ptr(50, 0.02));
    expect(r.commit).toBeUndefined();
    expect(r.error).toMatch(/one line/);
  });

  it('still makes a circle for a clearly curved set', () => {
    expect(circumcentre({ x: 0, y: 0 }, { x: 50, y: 5 }, { x: 100, y: 0 })).not.toBeNull();
  });
});

describe('item 4: the arc end is on the arc', () => {
  it('projects the stored end onto the radius', () => {
    const t = createTool('arcCentre', ctx());
    t.handle(ptr(0, 0));
    t.handle(ptr(10, 0));
    const r = t.handle(ptr(0, 20));
    const batch = (r.commit as { batch: SketchBatch }).batch;
    const sk = resolveSketch(batch.entities);
    const arcEntity = batch.entities.find((e) => e.kind === 'arc') as { end: string };
    const stored = sk.points.get(arcEntity.end)!;
    expect(Math.hypot(stored.x, stored.y)).toBeCloseTo(10, 6);
    const arc = [...sk.curves][0]!.curve as Parameters<typeof arcEnd>[0];
    const drawn = arcEnd(arc);
    expect(Math.hypot(stored.x - drawn.x, stored.y - drawn.y)).toBeLessThan(1e-6);
  });
});

describe('item 5: a typed slot length is a distance between the centres', () => {
  it('stores the length as a distance constraint', () => {
    const host = new MemorySketchHost(frame, {});
    const s = new SketchSession(host, { ids: createIdSource(1) });
    s.setMode('slot');
    click(s, 0, 0);
    s.key({ key: 'char', ch: '4', shift: false });
    s.key({ key: 'char', ch: '0', shift: false });
    s.key({ key: 'Enter' });
    s.pointerMove(inp(40, 5));
    click(s, 40, 5);
    const dist = host.snapshot().constraints.find((c) => c.constraint.kind === 'distance');
    expect(dist).toBeTruthy();
    expect((dist!.constraint as { value: { expr: string } }).value.expr).toBe('40 mm');
  });
});

describe('item 9: horizontal and vertical distances are positive', () => {
  it('orders the corners of a rectangle drawn leftwards and downwards', () => {
    const t = createTool('rectangleCorner', ctx());
    t.handle(ptr(50, 50));
    t.handle({ type: 'move', sample: { cursor: { x: 10, y: 20 }, point: { x: 10, y: 20 }, snap: free, hitEntity: null } });
    t.handle({ type: 'char', ch: '2' });
    t.handle({ type: 'char', ch: '0' });
    t.handle({ type: 'next' });
    t.handle({ type: 'char', ch: '1' });
    t.handle({ type: 'char', ch: '0' });
    const r = t.handle({ type: 'enter' });
    const batch = (r.commit as { batch: SketchBatch }).batch;
    const sk = resolveSketch(batch.entities);
    for (const c of batch.constraints) {
      const k = c.constraint;
      if (k.kind !== 'horizontalDistance' && k.kind !== 'verticalDistance') continue;
      const a = sk.points.get(k.a.entity)!;
      const b = sk.points.get(k.b.entity)!;
      if (k.kind === 'horizontalDistance') expect(b.x).toBeGreaterThan(a.x);
      else expect(b.y).toBeGreaterThan(a.y);
    }
    expect(kinds(batch)).toEqual(expect.arrayContaining(['horizontalDistance', 'verticalDistance']));
  });
});

describe('item 6: a polygon stays regular', () => {
  it('ties every vertex to the centre with equal construction spokes and equal sides', () => {
    const t = createTool('polygon', ctx());
    t.handle(ptr(0, 0));
    const r = t.handle(ptr(10, 0));
    const batch = (r.commit as { batch: SketchBatch }).batch;
    const spokes = batch.entities.filter((e) => e.kind === 'line' && e.construction);
    expect(spokes).toHaveLength(6);
    const equal = batch.constraints.filter((c) => c.constraint.kind === 'equal');
    // n-1 equal spokes plus n-1 equal sides.
    expect(equal).toHaveLength(10);
    expect(batch.entities.some((e) => e.kind === 'circle')).toBe(false);
  });

  it('a typed radius fixes the spoke length with a distance', () => {
    const t = createTool('polygon', ctx());
    t.handle(ptr(0, 0));
    t.handle({ type: 'char', ch: '5' } as never);
    t.handle({ type: 'next' } as never);
    t.handle({ type: 'char', ch: '8' } as never);
    const r = t.handle({ type: 'enter' });
    const batch = (r.commit as { batch: SketchBatch } | undefined)?.batch;
    expect(batch).toBeTruthy();
    expect(kinds(batch!)).toContain('distance');
  });
});

describe('item 7: a rim point on a circle that is not an entity is reported as not kept', () => {
  const endpoint = (x: number, y: number) => ({ kind: 'endpoint' as const, point: { x, y }, priority: 10, implies: [{ kind: 'coincident' as const, with: { entity: 'p9', point: 'self' as const } }], entityIds: ['p9'] });

  it('a three-point circle through an existing point keeps the geometry, defers the relation, and adds no distance', () => {
    const t = createTool('circleThreePoint', ctx());
    t.handle(ptr(0, 0, endpoint(0, 0)));
    t.handle(ptr(10, 0));
    const r = t.handle(ptr(0, 10));
    const batch = (r.commit as { batch: SketchBatch }).batch;
    expect(kinds(batch)).not.toContain('distance');
    expect(batch.deferred).toEqual([{ kind: 'onEntity', point: 'p9', entity: null }]);
    const circle = batch.entities.find((e) => e.kind === 'circle') as { radius: number };
    expect(circle.radius).toBeCloseTo(5 * Math.SQRT2, 6);
  });

  it('a centre-radius circle with its rim snapped to a point defers the relation', () => {
    const t = createTool('circleCentre', ctx());
    t.handle(ptr(0, 0));
    const r = t.handle(ptr(10, 0, endpoint(10, 0)));
    const batch = (r.commit as { batch: SketchBatch }).batch;
    expect(kinds(batch)).not.toContain('distance');
    expect(batch.deferred).toEqual([{ kind: 'onEntity', point: 'p9', entity: null }]);
  });

  it('after the relation is not kept, resizing the circle leaves no contradictory constraint', () => {
    const host = new MemorySketchHost(frame, { entities: [{ id: 'p9', kind: 'point', x: 10, y: 0 }] });
    const s = new SketchSession(host, { ids: createIdSource(1) });
    s.setMode('circleCentre');
    click(s, 0, 0);
    s.pointerMove(inp(10, 0.1));
    expect(s.view().snap.kind).toBe('endpoint');
    click(s, 10, 0.1);
    expect(s.view().notice).toContain('point on curve');
    const circle = host.snapshot().entities.find((e) => e.kind === 'circle')!;
    const radius = host.addEntities({
      entities: [],
      constraints: [{ id: 'rk', enabled: true, constraint: { kind: 'radius', entity: circle.id, value: { expr: '20 mm' } } }],
      deferred: [],
    });
    expect(radius.ok).toBe(true);
    const distances = host.snapshot().constraints.filter((c) => c.constraint.kind === 'distance');
    expect(distances).toEqual([]);
  });
});

describe('item 12: deferred relations are not duplicated', () => {
  it('stores one point-on-curve relation for one point-on-curve snap, and reports none as deferred', () => {
    // A point on a line is a relation the schema holds (P3-03), so it is stored once, not reported as deferred.
    const t = createTool('point', ctx());
    const snap = { kind: 'onCurve' as const, point: { x: 30, y: 0 }, priority: 50, implies: [{ kind: 'onEntity' as const, entity: 'l1' }], entityIds: ['l1'] };
    const r = t.handle({ type: 'press', sample: { cursor: { x: 30, y: 0.1 }, point: { x: 30, y: 0 }, snap, hitEntity: null } });
    const batch = (r.commit as { batch: SketchBatch }).batch;
    expect(batch.deferred).toHaveLength(0);
    expect(batch.constraints.filter((c) => c.constraint.kind === 'pointOnCurve')).toHaveLength(1);
  });
});

describe('item 14: parallel sides are asserted', () => {
  it('a line snapped parallel to an existing line carries a parallel constraint to that line', () => {
    const entities: SketchEntity[] = [
      { id: 'a', kind: 'point', x: 0, y: 0 },
      { id: 'b', kind: 'point', x: 10, y: 5 },
      { id: 'l1', kind: 'line', start: 'a', end: 'b' },
    ];
    const host = new MemorySketchHost(frame, { entities });
    const s = new SketchSession(host, { ids: createIdSource(1) });
    s.setMode('line');
    click(s, 0, 20);
    s.pointerMove(inp(30, 35.1));
    expect(s.view().snap.kind).toBe('parallel');
    click(s, 30, 35.1);
    const par = host.snapshot().constraints.find((c) => c.constraint.kind === 'parallel');
    expect(par).toBeTruthy();
    expect(par!.constraint).toMatchObject({ kind: 'parallel', b: 'l1' });
  });
});

describe('polish: the typed-size box shows the live measured value', () => {
  it('a rectangle shows its width and height as it is drawn, before anything is typed', () => {
    const t = createTool('rectangleCorner', ctx());
    t.handle(ptr(50, 50));
    t.handle({ type: 'move', sample: { cursor: { x: 10, y: 20 }, point: { x: 10, y: 20 }, snap: free, hitEntity: null } });
    const hud = t.hud();
    expect(hud!.fields.map((f) => f.text)).toEqual(['', '']);
    expect(hud!.fields.map((f) => f.measured)).toEqual([40, 30]);
  });
});

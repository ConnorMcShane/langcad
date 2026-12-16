// P3-03 in the sketch tool: the distance from a point or a circle's centre to a line, the distance between two parallel
// lines (and the angle when they are not parallel), and the sketch origin as a pick. Each case drives the real session
// with pointer inputs, as the user does, and reads the constraint the host stores.

import { describe, expect, it } from 'vitest';
import { SKETCH_ORIGIN_ID } from '@cad/document';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchConstraint, type SketchEntity } from '../model/types';
import { dimensionGraphics } from '../geometry/dimensions';
import { resolveSketch } from '../geometry/resolve';

const frame = frameFromReferencePlane('plane-xy');
const input = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({
  cursor: { x, y },
  tolerance: 0.5,
  suppress: false,
  hit: null,
  additive: false,
  ...extra,
});
const ch = (c: string) => ({ key: 'char' as const, ch: c, shift: false });

function setup(entities: SketchEntity[]) {
  const host = new MemorySketchHost(frame, { entities });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  session.key(ch('d'));
  return { host, session };
}

function dimensions(host: MemorySketchHost): SketchConstraint[] {
  return host.snapshot().constraints.filter((c) => 'value' in c.constraint);
}

/** A 100 x 60 plate with a circle centred 10 mm from the left edge and 15 mm from the bottom edge, of radius 5. */
const PLATE: SketchEntity[] = [
  { id: 'p1', kind: 'point', x: 0, y: 0 },
  { id: 'p2', kind: 'point', x: 100, y: 0 },
  { id: 'p3', kind: 'point', x: 100, y: 60 },
  { id: 'p4', kind: 'point', x: 0, y: 60 },
  { id: 'bottom', kind: 'line', start: 'p1', end: 'p2' },
  { id: 'right', kind: 'line', start: 'p2', end: 'p3' },
  { id: 'top', kind: 'line', start: 'p3', end: 'p4' },
  { id: 'left', kind: 'line', start: 'p4', end: 'p1' },
  { id: 'hc', kind: 'point', x: 10, y: 15 },
  { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
];

describe('dimension tool: a circle centre to the edges, placed with real pointer presses', () => {
  it('the centre of a circle to the left edge is 10 mm, and the dimension is stored on the centre', () => {
    const { session, host } = setup(PLATE);
    session.pointerDown(input(10, 15, { hit: 'hole' }));
    session.pointerDown(input(0, 30, { hit: 'left' }));
    expect(session.view().error).toBeNull();
    session.pointerDown(input(-8, 30));
    expect(session.view().valueBox).toMatchObject({ text: '10', unit: 'mm', what: 'Distance to line', error: null });
    session.commitDimensionValue('10');
    expect(dimensions(host)[0]!.constraint).toMatchObject({ kind: 'distanceToLine', a: { entity: 'hole', point: 'center' }, line: 'left', value: { expr: '10 mm' } });
  });

  it('the same circle to the bottom edge is 15 mm', () => {
    const { session, host } = setup(PLATE);
    session.pointerDown(input(10, 15, { hit: 'hole' }));
    session.pointerDown(input(50, 0, { hit: 'bottom' }));
    session.pointerDown(input(60, -8));
    expect(session.view().valueBox).toMatchObject({ text: '15', what: 'Distance to line' });
    session.commitDimensionValue('15');
    expect(dimensions(host)).toHaveLength(1);
    expect(dimensions(host)[0]!.constraint).toMatchObject({ kind: 'distanceToLine', line: 'bottom', value: { expr: '15 mm' } });
  });

  it('a circle whose centre is on the line has no distance, and the refusal says so', () => {
    const { session, host } = setup([...PLATE.slice(0, 5), { id: 'hc', kind: 'point', x: 30, y: 0 }, { id: 'hole', kind: 'circle', center: 'hc', radius: 5 }]);
    session.pointerDown(input(30, 0, { hit: 'hole' }));
    session.pointerDown(input(50, 0, { hit: 'bottom' }));
    expect(session.view().error).toMatch(/on the line/);
    expect(dimensions(host)).toHaveLength(0);
  });
});

describe('dimension tool: two parallel lines', () => {
  it('two parallel edges get the distance between them; the pointer side does not matter', () => {
    const { session, host } = setup(PLATE);
    session.pointerDown(input(50, 0, { hit: 'bottom' }));
    session.pointerDown(input(50, 60, { hit: 'top' }));
    expect(session.view().error).toBeNull();
    session.pointerDown(input(110, 30));
    expect(session.view().valueBox).toMatchObject({ text: '60', unit: 'mm', what: 'Distance between lines', error: null });
    session.commitDimensionValue('60');
    expect(dimensions(host)[0]!.constraint).toMatchObject({ kind: 'distanceBetweenLines', a: 'bottom', b: 'top', value: { expr: '60 mm' } });
  });

  it('two lines that are not parallel still make an angle', () => {
    const { session, host } = setup(PLATE);
    session.pointerDown(input(50, 0, { hit: 'bottom' }));
    session.pointerDown(input(100, 30, { hit: 'right' }));
    session.pointerDown(input(120, 40));
    expect(session.view().valueBox).toMatchObject({ text: '90', unit: 'deg', what: 'Angle' });
    session.commitDimensionValue('90');
    expect(dimensions(host)[0]!.constraint).toMatchObject({ kind: 'angle', a: 'bottom', b: 'right' });
  });

  it('the measured segment runs from the start of the second line to the first, as the solver holds it', () => {
    const sketch = resolveSketch(PLATE);
    const graphics = dimensionGraphics(sketch, [{ id: 'g', enabled: true, constraint: { kind: 'distanceBetweenLines', a: 'bottom', b: 'top', value: { expr: '60 mm' } } }]);
    expect(graphics).toHaveLength(1);
    // 'top' starts at (100, 60) (its start is p3) and its foot on 'bottom' is (100, 0): a 60 mm segment.
    const [seg] = graphics[0]!.lines;
    expect(seg!.length).toBe(2);
    expect(seg![0]).toEqual({ x: 100, y: 60 });
    expect(seg![1]!.x).toBeCloseTo(100, 9);
    expect(seg![1]!.y).toBeCloseTo(0, 9);
  });
});

describe('dimension tool: the sketch origin', () => {
  // The origin is not an entity. It is picked by its snap, where the cursor is at (0, 0) and no entity is there.
  const OFF_ORIGIN: SketchEntity[] = [
    { id: 'v1', kind: 'point', x: 50, y: -10 },
    { id: 'v2', kind: 'point', x: 50, y: 30 },
    { id: 'vert', kind: 'line', start: 'v1', end: 'v2' },
  ];

  it('the origin to a line is the distance from the origin, stored against the origin reference', () => {
    const { session, host } = setup(OFF_ORIGIN);
    session.pointerDown(input(0, 0));
    session.pointerDown(input(50, 10, { hit: 'vert' }));
    expect(session.view().error).toBeNull();
    session.pointerDown(input(60, -20));
    expect(session.view().valueBox).toMatchObject({ text: '50', what: 'Distance to line' });
    session.commitDimensionValue('50');
    expect(dimensions(host)[0]!.constraint).toMatchObject({ kind: 'distanceToLine', a: { entity: SKETCH_ORIGIN_ID, point: 'self' }, line: 'vert', value: { expr: '50 mm' } });
  });

  it('the origin is never listed as an entity of the sketch', () => {
    const { host } = setup(OFF_ORIGIN);
    expect(host.snapshot().entities.map((e) => e.id)).not.toContain(SKETCH_ORIGIN_ID);
  });
  it('a line picked first and a circle second makes the distance from the circle centre to the line', () => {
    const { session, host } = setup(PLATE);
    session.pointerDown(input(0, 30, { hit: 'left' }));
    session.pointerDown(input(10, 15, { hit: 'hole' }));
    expect(session.view().error).toBeNull();
    session.pointerDown(input(-8, 30));
    expect(session.view().valueBox).toMatchObject({ text: '10', unit: 'mm', what: 'Distance to line', error: null });
    session.commitDimensionValue('10');
    expect(dimensions(host)[0]!.constraint).toMatchObject({ kind: 'distanceToLine', a: { entity: 'hole', point: 'center' }, line: 'left' });
  });
});

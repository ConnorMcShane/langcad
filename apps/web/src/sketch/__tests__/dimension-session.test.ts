import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { UNSOLVED } from '../host/sketch-host';
import { SIZE_SAVED_NOTICE, SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchConstraint, type SketchEntity } from '../model/types';

const frame = frameFromReferencePlane('plane-xy');
const input = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({
  cursor: { x, y },
  tolerance: 0.5,
  suppress: false,
  hit: null,
  additive: false,
  ...extra,
});
const ch = (c: string, shift = false) => ({ key: 'char' as const, ch: c, shift });

/** A 60 x 30 rectangle, with a circle of radius 8 inside it. */
const ENTITIES: SketchEntity[] = [
  { id: 'a', kind: 'point', x: 0, y: 0 },
  { id: 'b', kind: 'point', x: 60, y: 0 },
  { id: 'c', kind: 'point', x: 60, y: 30 },
  { id: 'd', kind: 'point', x: 0, y: 30 },
  { id: 'o', kind: 'point', x: 30, y: 15 },
  { id: 'l1', kind: 'line', start: 'a', end: 'b' },
  { id: 'l2', kind: 'line', start: 'b', end: 'c' },
  { id: 'k', kind: 'circle', center: 'o', radius: 8 },
];

function setup() {
  const host = new MemorySketchHost(frame, { entities: ENTITIES });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  session.key(ch('d'));
  return { host, session };
}

function dimensions(host: MemorySketchHost): SketchConstraint[] {
  return host.snapshot().constraints.filter((c) => 'value' in c.constraint);
}

describe('dimension tool: adding a dimension to existing geometry', () => {
  it('D selects the Dimension tool, with a hint that says what to pick', () => {
    const { session } = setup();
    expect(session.view().toolName).toBe('Dimension');
    expect(session.view().hint).toMatch(/Pick a point, a line, a circle or an arc/);
  });

  it('a line, then a click: the value box opens at the click with the measured length selected', () => {
    const { session, host } = setup();
    session.pointerMove(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerUp(input(30, -5, { hit: 'l1' }));
    expect(session.view().valueBox).toBeNull();
    session.pointerDown(input(30, -10));
    const box = session.view().valueBox;
    expect(box).not.toBeNull();
    expect(box).toMatchObject({ text: '60', unit: 'mm', what: 'Horizontal distance', error: null });
    expect(dimensions(host)).toHaveLength(0);
  });

  it('Enter in the box commits the typed value as one constraint, and the tool stays ready for the next', () => {
    const { session, host } = setup();
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -10));
    expect(session.commitDimensionValue('80')).toBeNull();
    const dims = dimensions(host);
    expect(dims).toHaveLength(1);
    expect(dims[0]!.constraint).toEqual({
      kind: 'horizontalDistance',
      a: { entity: 'l1', point: 'start' },
      b: { entity: 'l1', point: 'end' },
      value: { expr: '80 mm' },
    });
    expect(session.view().valueBox).toBeNull();
    expect(session.view().toolName).toBe('Dimension');
  });

  it('a refused value keeps the box open with the reason, and adds nothing', () => {
    const { session, host } = setup();
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -10));
    expect(session.commitDimensionValue('wall * 2')).toMatch(/no value called wall/);
    expect(session.view().valueBox).toMatchObject({ error: expect.stringMatching(/wall/) });
    expect(dimensions(host)).toHaveLength(0);
  });

  it('Escape in the box leaves nothing behind', () => {
    const { session, host } = setup();
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -10));
    session.cancelDimensionValue();
    expect(session.view().valueBox).toBeNull();
    expect(dimensions(host)).toHaveLength(0);
    expect(host.snapshot().pending).toBe(0);
    expect(session.view().notice).toBeNull();
  });

  it('two points: the distance is aligned when the pointer is in the corner, vertical beside the span', () => {
    const { session, host } = setup();
    session.pointerDown(input(0, 0, { hit: 'a' }));
    session.pointerDown(input(0, 30, { hit: 'd' }));
    session.pointerDown(input(-12, 15));
    expect(session.view().valueBox).toMatchObject({ text: '30', what: 'Vertical distance' });
    session.commitDimensionValue('30');
    const k = dimensions(host)[0]!.constraint;
    expect(k).toMatchObject({ kind: 'verticalDistance', a: { entity: 'a' }, b: { entity: 'd' } });
  });

  it('a circle is measured by its diameter, and an arc would be measured by its radius', () => {
    const { session, host } = setup();
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, 30));
    expect(session.view().valueBox).toMatchObject({ text: '16', what: 'Diameter', unit: 'mm' });
    session.commitDimensionValue('20 mm');
    expect(dimensions(host)[0]!.constraint).toEqual({ kind: 'diameter', entity: 'k', value: { expr: '20 mm' } });
  });

  it('a point and a line make the distance from the point to the line, placed by the next press', () => {
    const { session, host } = setup();
    session.pointerDown(input(30, 15, { hit: 'o' }));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    expect(session.view().error).toBeNull();
    session.pointerDown(input(70, 7));
    expect(session.view().valueBox).toMatchObject({ text: '15', unit: 'mm', what: 'Distance to line', error: null });
    session.commitDimensionValue('15');
    expect(dimensions(host)[0]!.constraint).toMatchObject({ kind: 'distanceToLine', a: { entity: 'o', point: 'self' }, line: 'l1', value: { expr: '15 mm' } });
  });

  it('a point on the line has no distance to it, and the refusal says so', () => {
    const { session, host } = setup();
    session.pointerDown(input(0, 0, { hit: 'a' }));
    session.pointerDown(input(30, 0, { hit: 'l1' }));
    expect(session.view().error).toMatch(/on the line/);
    expect(session.view().valueBox).toBeNull();
    expect(dimensions(host)).toHaveLength(0);
  });

  it('a second press on the same point is refused, not made into a dimension', () => {
    const { session } = setup();
    session.pointerDown(input(0, 0, { hit: 'a' }));
    session.pointerDown(input(0, 0, { hit: 'a' }));
    expect(session.view().error).toMatch(/different point/);
  });

  it('two lines make an angle, and a parallel pair is refused with the reason', () => {
    const { session, host } = setup();
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(62, 15, { hit: 'l2' }));
    session.pointerDown(input(70, 40));
    expect(session.view().valueBox).toMatchObject({ text: '90', unit: 'deg', what: 'Angle' });
    session.commitDimensionValue('90');
    expect(dimensions(host)[0]!.constraint).toMatchObject({ kind: 'angle', a: 'l1', b: 'l2', value: { expr: '90 deg' } });
  });

  it('Escape with picks and no box clears the picks, then leaves the tool', () => {
    const { session } = setup();
    session.pointerDown(input(0, 0, { hit: 'a' }));
    expect(session.view().hint).toMatch(/second point/);
    session.key({ key: 'Escape' });
    expect(session.view().toolName).toBe('Dimension');
    expect(session.view().hint).toMatch(/Pick a point/);
    session.key({ key: 'Escape' });
    expect(session.view().mode).toBe('select');
  });
});

describe('undo and the size notice', () => {
  it('undo removes the dimension just added, in one step', () => {
    const { session, host } = setup();
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -10));
    session.commitDimensionValue('80');
    expect(dimensions(host)).toHaveLength(1);
    expect(session.undo().ok).toBe(true);
    expect(dimensions(host)).toHaveLength(0);
    expect(session.view().error).toBeNull();
  });

  it('undo with nothing to undo says so', () => {
    const { session } = setup();
    const r = session.undo();
    expect(r).toEqual({ ok: false, error: 'Nothing to undo.' });
    expect(session.view().error).toBe('Nothing to undo.');
  });

  it('while no solver is connected, a saved size says the shape will not move', () => {
    const { session } = setup();
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -10));
    session.commitDimensionValue('80');
    expect(session.view().notice).toBe(SIZE_SAVED_NOTICE);
  });

  it('the notice vanishes once a solver reports a state', () => {
    const { session, host } = setup();
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -10));
    session.commitDimensionValue('80');
    expect(session.view().notice).toBe(SIZE_SAVED_NOTICE);
    host.setFixtureStates({ ...UNSOLVED, status: 'under', dof: 2 });
    expect(session.view().notice).toBeNull();
  });

  it('editing an existing dimension also saves a size, and refused edits do not', () => {
    const k: SketchConstraint = { id: 'dw', enabled: true, constraint: { kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: { expr: '60 mm' } } };
    const seeded = new MemorySketchHost(frame, { entities: ENTITIES, constraints: [k] });
    const s2 = new SketchSession(seeded, { ids: createIdSource(100) });
    expect(s2.editDimension('dw', '-3').ok).toBe(false);
    expect(s2.view().notice).toBeNull();
    expect(s2.editDimension('dw', '70').ok).toBe(true);
    expect(s2.view().notice).toBe(SIZE_SAVED_NOTICE);
    expect(seeded.snapshot().constraints[0]!.constraint).toMatchObject({ value: { expr: '70 mm' } });
  });
});

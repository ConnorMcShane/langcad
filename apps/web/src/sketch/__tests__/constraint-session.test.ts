import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchConstraint, type SketchEntity, type SketchConstraintKind } from '../model/types';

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
const DEL = { key: 'Delete' as const, shift: false };
const ESC = { key: 'Escape' as const, shift: false };

/** A 60 x 30 rectangle a b c d, with a circle k (radius 8) and a second circle k2 (radius 4). */
const ENTITIES: SketchEntity[] = [
  { id: 'a', kind: 'point', x: 0, y: 0 },
  { id: 'b', kind: 'point', x: 60, y: 0 },
  { id: 'c', kind: 'point', x: 60, y: 30 },
  { id: 'd', kind: 'point', x: 0, y: 30 },
  { id: 'o', kind: 'point', x: 30, y: 15 },
  { id: 'q', kind: 'point', x: 10, y: 5 },
  { id: 'l1', kind: 'line', start: 'a', end: 'b' },
  { id: 'l2', kind: 'line', start: 'b', end: 'c' },
  { id: 'l3', kind: 'line', start: 'd', end: 'c' },
  { id: 'k', kind: 'circle', center: 'o', radius: 8 },
  { id: 'k2', kind: 'circle', center: 'q', radius: 4 },
];

function setup(entities: SketchEntity[] = ENTITIES) {
  const host = new MemorySketchHost(frame, { entities });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  return { host, session };
}

function constraintsOf(host: MemorySketchHost): SketchConstraintKind[] {
  return host.snapshot().constraints.filter((c) => !('value' in c.constraint)).map((c) => c.constraint);
}

function allConstraints(host: MemorySketchHost): readonly SketchConstraint[] {
  return host.snapshot().constraints;
}

/** Hits an entity, with the pointer on it at (x, y). */
function hit(session: SketchSession, id: string, x: number, y: number) {
  session.pointerMove(input(x, y, { hit: id }));
  session.pointerDown(input(x, y, { hit: id }));
  session.pointerUp(input(x, y, { hit: id }));
}

describe('constraint tools: press the method, then pick', () => {
  it('the letter key selects the method, and the hint says what to pick', () => {
    const { session } = setup();
    session.key(ch('h'));
    expect(session.view().toolName).toBe('Horizontal');
    expect(session.view().hint).toBe('Pick a line.');
  });

  it('horizontal: press H, pick a line, one constraint is added', () => {
    const { session, host } = setup();
    session.key(ch('h'));
    hit(session, 'l1', 30, 0);
    expect(constraintsOf(host)).toEqual([{ kind: 'horizontal', line: 'l1' }]);
    expect(session.view().error).toBeNull();
  });

  it('coincident: press O, pick two points, one constraint is added', () => {
    const { session, host } = setup();
    session.key(ch('o'));
    hit(session, 'a', 0, 0);
    expect(session.view().hint).toBe('Pick the second point.');
    hit(session, 'd', 0, 30);
    expect(constraintsOf(host)).toEqual([
      {
        kind: 'coincident',
        a: { entity: 'a', point: 'self' },
        b: { entity: 'd', point: 'self' },
      },
    ]);
  });

  it('coincident: a line picks its nearest end', () => {
    const { session, host } = setup();
    session.key(ch('o'));
    hit(session, 'l1', 59, 1);
    hit(session, 'l3', 1, 29);
    expect(constraintsOf(host)[0]).toEqual({
      kind: 'coincident',
      a: { entity: 'l1', point: 'end' },
      b: { entity: 'l3', point: 'start' },
    });
  });

  it('parallel: press K, pick two lines', () => {
    const { session, host } = setup();
    session.key(ch('k'));
    hit(session, 'l1', 30, 0);
    expect(session.view().hint).toBe('Pick the second line.');
    hit(session, 'l3', 30, 30);
    expect(constraintsOf(host)).toEqual([{ kind: 'parallel', a: 'l1', b: 'l3' }]);
  });

  it('a wrong pick is refused in plain words and nothing is added', () => {
    const { session, host } = setup();
    session.key(ch('k'));
    hit(session, 'l1', 30, 0);
    hit(session, 'a', 0, 0);
    expect(session.view().error).toBe('Parallel needs two lines.');
    expect(constraintsOf(host)).toHaveLength(0);
  });

  it('tangent: a line then a circle is accepted; two lines are refused with the reason', () => {
    const { session, host } = setup();
    session.key(ch('u'));
    hit(session, 'l1', 30, 0);
    hit(session, 'l2', 60, 15);
    expect(session.view().error).toBe('Tangent to a line needs a circle or an arc.');
    expect(constraintsOf(host)).toHaveLength(0);
    hit(session, 'k', 38, 15);
    expect(constraintsOf(host)).toEqual([{ kind: 'tangent', a: 'l1', b: 'k' }]);
  });

  it('equal: a line and a circle are refused; two circles are equal', () => {
    const { session, host } = setup();
    session.key(ch('q'));
    hit(session, 'l1', 30, 0);
    hit(session, 'k', 38, 15);
    expect(session.view().error).toBe('Equal needs a second line.');
    hit(session, 'l2', 60, 15);
    expect(constraintsOf(host)).toEqual([{ kind: 'equal', a: 'l1', b: 'l2' }]);
  });

  it('midpoint: a point then a line, and the other way round, give the same relation', () => {
    const one = setup();
    one.session.key(ch('m'));
    hit(one.session, 'q', 10, 5);
    hit(one.session, 'l1', 30, 0);
    const two = setup();
    two.session.key(ch('m'));
    hit(two.session, 'l1', 30, 0);
    hit(two.session, 'q', 10, 5);
    expect(constraintsOf(one.host)).toEqual([{ kind: 'midpoint', point: { entity: 'q', point: 'self' }, line: 'l1' }]);
    expect(constraintsOf(two.host)).toEqual(constraintsOf(one.host));
  });

  it('concentric: two circles, and a line is refused', () => {
    const { session, host } = setup();
    session.key(ch('j'));
    hit(session, 'l1', 30, 0);
    expect(session.view().error).toBe('Concentric needs circles or arcs.');
    session.key(ch('j'));
    hit(session, 'k', 38, 15);
    hit(session, 'k2', 14, 5);
    expect(constraintsOf(host)).toEqual([{ kind: 'concentric', a: 'k', b: 'k2' }]);
  });

  it('symmetric: two points, then an axis line, one constraint', () => {
    const { session, host } = setup();
    session.key(ch('w'));
    hit(session, 'a', 0, 0);
    hit(session, 'c', 60, 30);
    hit(session, 'l1', 30, 0);
    expect(constraintsOf(host)).toEqual([
      {
        kind: 'symmetric',
        a: { entity: 'a', point: 'self' },
        b: { entity: 'c', point: 'self' },
        about: 'l1',
      },
    ]);
  });

  it('fix: one point, and it is fixed', () => {
    const { session, host } = setup();
    session.key(ch('z'));
    hit(session, 'o', 30, 15);
    expect(constraintsOf(host)).toEqual([{ kind: 'fixed', point: { entity: 'o', point: 'self' } }]);
  });

  it('the same point picked twice is refused', () => {
    const { session, host } = setup();
    session.key(ch('o'));
    hit(session, 'a', 0, 0);
    hit(session, 'a', 0, 0);
    expect(session.view().error).toBe('That is already picked. Pick something else.');
    expect(constraintsOf(host)).toHaveLength(0);
  });
});

describe('constraint tools: select first, then press the method', () => {
  it('a selected line and H add the horizontal at once, with nothing else to pick', () => {
    const { session, host } = setup();
    session.setSelection(['l1']);
    session.key(ch('h'));
    expect(constraintsOf(host)).toEqual([{ kind: 'horizontal', line: 'l1' }]);
    expect(session.view().error).toBeNull();
  });

  it('two selected lines and K add the parallel at once', () => {
    const { session, host } = setup();
    session.setSelection(['l1', 'l3']);
    session.key(ch('k'));
    expect(constraintsOf(host)).toEqual([{ kind: 'parallel', a: 'l1', b: 'l3' }]);
  });

  it('a selection that does not fit the method says why, and adds nothing', () => {
    const { session, host } = setup();
    session.setSelection(['a']);
    session.key(ch('h'));
    expect(session.view().error).toBe('Horizontal needs a line.');
    expect(constraintsOf(host)).toHaveLength(0);
  });

  it('a selection with more than the method takes uses only what it needs', () => {
    const { session, host } = setup();
    session.setSelection(['l1', 'l2', 'l3']);
    session.key(ch('k'));
    expect(constraintsOf(host)).toEqual([{ kind: 'parallel', a: 'l1', b: 'l2' }]);
  });
});

describe('constraint tools: no duplicates, one undo step, delete', () => {
  it('a relation already there is not added twice, whatever the order of picks', () => {
    const { session, host } = setup();
    session.key(ch('k'));
    hit(session, 'l1', 30, 0);
    hit(session, 'l3', 30, 30);
    session.key(ch('k'));
    hit(session, 'l3', 30, 30);
    hit(session, 'l1', 30, 0);
    expect(session.view().error).toBe('Parallel is already on this geometry.');
    expect(constraintsOf(host)).toHaveLength(1);
  });

  it('a horizontal that is already there is refused, and the tool stays armed', () => {
    const { session, host } = setup();
    session.setSelection(['l1']);
    session.key(ch('h'));
    session.setSelection([]);
    session.key(ch('h'));
    hit(session, 'l1', 30, 0);
    expect(session.view().error).toBe('Horizontal is already on this geometry.');
    expect(session.view().toolName).toBe('Horizontal');
    expect(constraintsOf(host)).toHaveLength(1);
  });

  it('each constraint is one undo step', () => {
    const { session, host } = setup();
    session.setSelection(['l1']);
    session.key(ch('h'));
    session.setSelection(['l2']);
    session.key(ch('i'));
    expect(constraintsOf(host)).toHaveLength(2);
    session.undo();
    expect(constraintsOf(host)).toEqual([{ kind: 'horizontal', line: 'l1' }]);
    session.undo();
    expect(constraintsOf(host)).toHaveLength(0);
  });

  it('a symbol can be selected and deleted, and undo brings it back', () => {
    const { session, host } = setup();
    session.setSelection(['l1']);
    session.key(ch('h'));
    const id = allConstraints(host)[0]!.id;
    session.key(ESC);
    session.setSelection([id]);
    session.key(DEL);
    expect(constraintsOf(host)).toHaveLength(0);
    session.undo();
    expect(constraintsOf(host)).toEqual([{ kind: 'horizontal', line: 'l1' }]);
  });

  it('Escape with picks clears them, and Escape again leaves the tool', () => {
    const { session } = setup();
    session.key(ch('k'));
    hit(session, 'l1', 30, 0);
    session.key(ESC);
    expect(session.view().toolName).toBe('Parallel');
    expect(session.view().hint).toBe('Pick the first line.');
    session.key(ESC);
    expect(session.view().toolName).toBe('Select');
  });
});

describe('dimensions on geometry that already has one', () => {
  it('a radius that is there is edited by a diameter, and the stored radius is half the typed diameter', () => {
    const { session, host } = setup();
    // A radius on circle k, as a file or the fixture would hold it.
    host.addEntities({
      entities: [],
      constraints: [{ id: 'dr', enabled: true, constraint: { kind: 'radius', entity: 'k', value: { expr: '8 mm' } } }],
      deferred: [],
    });
    session.key(ch('d'));
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, -30));
    // The box shows the diameter of the stored radius.
    expect(session.view().valueBox).toMatchObject({ text: '16', unit: 'mm' });
    expect(session.commitDimensionValue('20')).toBeNull();
    const dims = allConstraints(host).filter((c) => 'value' in c.constraint);
    expect(dims).toHaveLength(1);
    // Kept as the typed expression, converted: no rounded number is stored (see review-fixes.test.ts).
    expect(dims[0]!.constraint).toMatchObject({ kind: 'radius', value: { expr: '(20 mm) / 2' } });
  });

  const dimensioned = () => {
    const { session, host } = setup();
    session.key(ch('d'));
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -10));
    expect(session.commitDimensionValue('60')).toBeNull();
    return { session, host };
  };

  it('placing a length on a line that has one opens that dimension for editing, and adds no second', () => {
    const { session, host } = dimensioned();
    expect(allConstraints(host).filter((c) => 'value' in c.constraint)).toHaveLength(1);
    session.pointerDown(input(30, -5, { hit: 'l1' }));
    session.pointerDown(input(30, -10));
    expect(session.view().valueBox).toMatchObject({ text: '60', unit: 'mm' });
    expect(session.commitDimensionValue('75')).toBeNull();
    const dims = allConstraints(host).filter((c) => 'value' in c.constraint);
    expect(dims).toHaveLength(1);
    expect(dims[0]!.constraint).toMatchObject({ value: { expr: '75 mm' } });
  });

  it('the same two points in the same kind are the same dimension, in either pick order', () => {
    const { session, host } = dimensioned();
    session.pointerDown(input(0, 0, { hit: 'a' }));
    session.pointerDown(input(60, 0, { hit: 'b' }));
    session.pointerDown(input(30, -10));
    // Points a and b are the ends of l1, so the length dimension is already there.
    expect(session.view().valueBox).not.toBeNull();
    expect(session.commitDimensionValue('61')).toBeNull();
    expect(allConstraints(host).filter((c) => 'value' in c.constraint)).toHaveLength(1);
  });

  it('a circle that has a radius takes a diameter as the same size, and edits it', () => {
    const { session, host } = setup();
    session.key(ch('d'));
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, -30));
    expect(session.commitDimensionValue('16')).toBeNull();
    session.pointerDown(input(38, 15, { hit: 'k' }));
    session.pointerDown(input(30, -30));
    expect(session.view().valueBox).toMatchObject({ text: '16' });
    expect(session.commitDimensionValue('20')).toBeNull();
    const dims = allConstraints(host).filter((c) => 'value' in c.constraint);
    expect(dims).toHaveLength(1);
    expect(dims[0]!.constraint).toMatchObject({ kind: 'diameter', value: { expr: '20 mm' } });
  });
});

import { describe, expect, it } from 'vitest';
import { resolveSketch } from '../geometry/resolve';
import {
  acceptFor,
  buildConstraint,
  findSameRelation,
  isRepeat,
  pickCount,
  pickFromEntity,
  refusalFor,
  relationKey,
  type Pick,
} from '../tools/constraint-choice';
import { fitCount } from '../ui/overflow';

import type { SketchEntity } from '../model/types';

const ENTITIES: SketchEntity[] = [
  { id: 'a', kind: 'point', x: 0, y: 0 },
  { id: 'b', kind: 'point', x: 60, y: 0 },
  { id: 'c', kind: 'point', x: 60, y: 30 },
  { id: 'd', kind: 'point', x: 0, y: 30 },
  { id: 'o', kind: 'point', x: 30, y: 15 },
  { id: 'p', kind: 'point', x: 30, y: 15 },
  { id: 'l1', kind: 'line', start: 'a', end: 'b' },
  { id: 'l2', kind: 'line', start: 'b', end: 'c' },
  { id: 'l3', kind: 'line', start: 'd', end: 'c' },
  { id: 'k', kind: 'circle', center: 'o', radius: 8 },
  { id: 'k2', kind: 'circle', center: 'p', radius: 4 },
  { id: 'z', kind: 'line', start: 'a', end: 'a' },
];

const sketch = resolveSketch(ENTITIES);
const byId = (id: string) => ENTITIES.find((e) => e.id === id)!;
const lineOf = (id: string): Pick => ({ kind: 'line', id, at: { x: 0, y: 0 } });
const curveOf = (id: string): Pick => ({ kind: 'curve', id, shape: 'circle', at: { x: 0, y: 0 } });
const pointOf = (entity: string, point: 'self' | 'start' | 'end' | 'center'): Pick => ({
  kind: 'point',
  sel: { entity, point },
  at: { x: 0, y: 0 },
});

describe('constraint rules: how many picks and what each step takes', () => {
  it('each method takes the number of picks the schema needs', () => {
    expect(pickCount('horizontal')).toBe(1);
    expect(pickCount('vertical')).toBe(1);
    expect(pickCount('fixed')).toBe(1);
    expect(pickCount('coincident')).toBe(2);
    expect(pickCount('parallel')).toBe(2);
    expect(pickCount('midpoint')).toBe(2);
    expect(pickCount('symmetric')).toBe(3);
  });

  it('parallel takes lines only, both times', () => {
    expect(acceptFor('parallel', [])).toEqual({ point: false, line: true, curve: false });
    expect(acceptFor('parallel', [lineOf('l1')])).toEqual({ point: false, line: true, curve: false });
  });

  it('equal takes two lines, or two curves, never a mix', () => {
    expect(acceptFor('equal', [])).toEqual({ point: false, line: true, curve: true });
    expect(acceptFor('equal', [lineOf('l1')])).toEqual({ point: false, line: true, curve: false });
    expect(acceptFor('equal', [curveOf('k')])).toEqual({ point: false, line: false, curve: true });
  });

  it('tangent after a line takes a curve only', () => {
    expect(acceptFor('tangent', [lineOf('l1')])).toEqual({ point: false, line: false, curve: true });
    expect(acceptFor('tangent', [curveOf('k')])).toEqual({ point: false, line: true, curve: true });
  });

  it('midpoint takes a point then a line, or a line then a point', () => {
    expect(acceptFor('midpoint', [])).toEqual({ point: true, line: true, curve: false });
    expect(acceptFor('midpoint', [pointOf('a', 'self')])).toEqual({ point: false, line: true, curve: false });
    expect(acceptFor('midpoint', [lineOf('l1')])).toEqual({ point: true, line: false, curve: false });
  });

  it('symmetric takes two points, then a line or a point as the axis', () => {
    expect(acceptFor('symmetric', [pointOf('a', 'self')])).toEqual({ point: true, line: false, curve: false });
    expect(acceptFor('symmetric', [pointOf('a', 'self'), pointOf('c', 'self')])).toEqual({ point: true, line: true, curve: false });
  });

  it('every refusal is said in plain words, and names what is needed', () => {
    expect(refusalFor('parallel', [])).toBe('Parallel needs two lines.');
    expect(refusalFor('horizontal', [])).toBe('Horizontal needs a line.');
    expect(refusalFor('tangent', [lineOf('l1')])).toBe('Tangent to a line needs a circle or an arc.');
    expect(refusalFor('equal', [lineOf('l1')])).toBe('Equal needs a second line.');
    expect(refusalFor('midpoint', [pointOf('a', 'self')])).toBe('Midpoint needs a line for the second pick.');
    expect(refusalFor('fixed', [])).toMatch(/^Fix needs a point/);
  });

  it('picking the same thing twice is recognised', () => {
    expect(isRepeat([lineOf('l1')], lineOf('l1'))).toBe(true);
    expect(isRepeat([pointOf('a', 'self')], pointOf('a', 'self'))).toBe(true);
    expect(isRepeat([pointOf('a', 'self')], pointOf('a', 'start'))).toBe(false);
    expect(isRepeat([lineOf('l1')], lineOf('l2'))).toBe(false);
  });
});

describe('picking from an entity', () => {
  it('a point is itself', () => {
    expect(pickFromEntity(byId('a'), sketch, acceptFor('coincident', []), null, true)).toEqual({
      kind: 'point',
      sel: { entity: 'a', point: 'self' },
      at: { x: 0, y: 0 },
    });
  });

  it('a line is a line pick when lines are accepted', () => {
    const p = pickFromEntity(byId('l1'), sketch, acceptFor('horizontal', []), { x: 30, y: 0 }, true);
    expect(p).toMatchObject({ kind: 'line', id: 'l1' });
  });

  it('a line gives its nearest end when only points are accepted', () => {
    const near = pickFromEntity(byId('l1'), sketch, { point: true, line: false, curve: false }, { x: 58, y: 1 }, true);
    expect(near).toMatchObject({ kind: 'point', sel: { entity: 'l1', point: 'end' } });
    const far = pickFromEntity(byId('l1'), sketch, { point: true, line: false, curve: false }, { x: 2, y: 1 }, true);
    expect(far).toMatchObject({ kind: 'point', sel: { entity: 'l1', point: 'start' } });
  });

  it('a line is refused for a point when endpoints are not allowed (exact selection)', () => {
    expect(pickFromEntity(byId('l1'), sketch, { point: true, line: false, curve: false }, null, false)).toBeNull();
  });

  it('a circle gives its centre as a point, and is a curve when curves are accepted', () => {
    expect(pickFromEntity(byId('k'), sketch, { point: true, line: false, curve: false }, null, true)).toMatchObject({
      kind: 'point',
      sel: { entity: 'k', point: 'center' },
    });
    expect(pickFromEntity(byId('k'), sketch, { point: false, line: false, curve: true }, null, true)).toMatchObject({
      kind: 'curve',
      id: 'k',
      shape: 'circle',
    });
  });

  it('a point is refused when the step takes lines only', () => {
    expect(pickFromEntity(byId('a'), sketch, acceptFor('parallel', []), null, true)).toBeNull();
  });
});

describe('building the constraint, and degenerate picks', () => {
  it('coincident joins two point picks', () => {
    expect(buildConstraint('coincident', [pointOf('a', 'self'), pointOf('d', 'self')])).toEqual({
      kind: 'coincident',
      a: { entity: 'a', point: 'self' },
      b: { entity: 'd', point: 'self' },
    });
  });

  it('a zero-length line is a line pick, and its ends are two points at one place', () => {
    // The line z starts and ends at point a.
    const p = pickFromEntity(byId('z'), sketch, acceptFor('horizontal', []), null, true);
    expect(p).toMatchObject({ kind: 'line', id: 'z' });
    const ends = pickFromEntity(byId('z'), sketch, { point: true, line: false, curve: false }, { x: 0, y: 0 }, true);
    expect(ends).toMatchObject({ kind: 'point' });
  });

  it('the same point twice does not build a constraint', () => {
    expect(buildConstraint('coincident', [pointOf('a', 'self')])).toBeNull();
  });

  it('midpoint keeps the point and the line whichever order they came in', () => {
    const one = buildConstraint('midpoint', [pointOf('a', 'self'), lineOf('l2')]);
    const two = buildConstraint('midpoint', [lineOf('l2'), pointOf('a', 'self')]);
    expect(one).toEqual({ kind: 'midpoint', point: { entity: 'a', point: 'self' }, line: 'l2' });
    expect(two).toEqual(one);
  });

  it('symmetric takes a line axis or a point centre', () => {
    expect(buildConstraint('symmetric', [pointOf('a', 'self'), pointOf('c', 'self'), lineOf('l2')])).toMatchObject({ kind: 'symmetric', about: 'l2' });
    expect(buildConstraint('symmetric', [pointOf('a', 'self'), pointOf('c', 'self'), pointOf('o', 'self')])).toMatchObject({
      kind: 'symmetric',
      about: { entity: 'o', point: 'self' },
    });
  });

  it('parallel takes the two lines as picked, with no tolerance check of its own', () => {
    expect(buildConstraint('parallel', [lineOf('l1'), lineOf('l2')])).toEqual({ kind: 'parallel', a: 'l1', b: 'l2' });
  });
});

describe('the same relation', () => {
  it('a pair in either order is the same relation', () => {
    expect(relationKey({ kind: 'parallel', a: 'l1', b: 'l2' })).toBe(relationKey({ kind: 'parallel', a: 'l2', b: 'l1' }));
    expect(relationKey({ kind: 'coincident', a: { entity: 'a', point: 'self' }, b: { entity: 'd', point: 'self' } })).toBe(
      relationKey({ kind: 'coincident', a: { entity: 'd', point: 'self' }, b: { entity: 'a', point: 'self' } }),
    );
  });

  it('a different kind on the same geometry is a different relation', () => {
    expect(relationKey({ kind: 'parallel', a: 'l1', b: 'l2' })).not.toBe(relationKey({ kind: 'perpendicular', a: 'l1', b: 'l2' }));
  });

  it('radius and diameter of one circle state the same size', () => {
    expect(relationKey({ kind: 'radius', entity: 'k', value: { expr: '8 mm' } })).toBe(
      relationKey({ kind: 'diameter', entity: 'k', value: { expr: '16 mm' } }),
    );
    expect(relationKey({ kind: 'radius', entity: 'k', value: { expr: '8 mm' } })).not.toBe(
      relationKey({ kind: 'radius', entity: 'k2', value: { expr: '8 mm' } }),
    );
  });

  it('findSameRelation finds the existing constraint, whatever the order of its picks', () => {
    const existing = [{ id: 'c1', constraint: { kind: 'parallel', a: 'l2', b: 'l1' } as const }];
    expect(findSameRelation(existing, { kind: 'parallel', a: 'l1', b: 'l2' })?.id).toBe('c1');
    expect(findSameRelation(existing, { kind: 'horizontal', line: 'l1' })).toBeUndefined();
  });

  it('a relation that the method only needs once is found on its line', () => {
    const existing = [{ id: 'h', constraint: { kind: 'horizontal', line: 'l1' } as const }];
    expect(findSameRelation(existing, { kind: 'horizontal', line: 'l1' })?.id).toBe('h');
  });
});

describe('toolbar overflow', () => {
  it('keeps every group when they fit', () => {
    expect(fitCount([100, 100, 100], 400, 50)).toBe(3);
  });

  it('keeps room for the More button, and moves the groups after the last one that fits', () => {
    expect(fitCount([100, 100, 100], 260, 50)).toBe(2);
    expect(fitCount([100, 100, 100], 150, 50)).toBe(1);
  });

  it('moves everything when not even one group fits beside More', () => {
    expect(fitCount([100, 100], 120, 50)).toBe(0);
  });

  it('an empty row has nothing to move', () => {
    expect(fitCount([], 0, 50)).toBe(0);
  });
});

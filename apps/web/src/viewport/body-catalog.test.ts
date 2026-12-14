import { describe, expect, it } from 'vitest';
import { createBodyCatalog } from './body-catalog';
import { boxWithHole } from '../../dev/fixtures/box-hole';

describe('body catalog', () => {
  it('stores a valid body and replaces it by id, keeping the others', () => {
    const cat = createBodyCatalog();
    const a = boxWithHole('a');
    const b = boxWithHole('b');
    expect(cat.getState().putBody(a)).toEqual([]);
    expect(cat.getState().putBody(b)).toEqual([]);
    const before = cat.getState().bodies;
    const a2 = boxWithHole('a');
    cat.getState().putBody(a2);
    const after = cat.getState().bodies;
    expect(after.a).toBe(a2);
    expect(after.b).toBe(before.b);
  });

  it('refuses an invalid body and returns the problems', () => {
    const cat = createBodyCatalog();
    const bad = { ...boxWithHole('bad'), indices: new Uint32Array([0, 1, 9999]) };
    const errors = cat.getState().putBody(bad);
    expect(errors.length).toBeGreaterThan(0);
    expect(cat.getState().bodies.bad).toBeUndefined();
  });

  it('removes one body or all of them', () => {
    const cat = createBodyCatalog();
    cat.getState().putBody(boxWithHole('a'));
    cat.getState().putBody(boxWithHole('b'));
    cat.getState().removeBody('a');
    expect(Object.keys(cat.getState().bodies)).toEqual(['b']);
    cat.getState().clearBodies();
    expect(Object.keys(cat.getState().bodies)).toEqual([]);
  });
});

// P7-02b: picking a sweep path in the view. A click on a sketch curve takes its connected chain; a click on a helix takes it.

import { describe, expect, it } from 'vitest';
import { chainOfCurve, pickPathTarget, type HelixPolyline } from './curve-pick';
import type { DisplaySketch } from './finished-sketch';

/** A sketch in the XY plane of the model (origin 0, x = X, y = Y, normal Z), with the given polylines and their ids. */
function sketchOf(curves: { id: string; pts: [number, number][] }[]): DisplaySketch {
  return {
    sketchId: 'sk',
    name: 'Sketch 1',
    frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] },
    curves: curves.map((c) => c.pts.map(([x, y]) => ({ x, y }))),
    curveIds: curves.map((c) => c.id),
    regions: [],
    points: [],
  };
}

describe('chainOfCurve', () => {
  it('a chain of three lines joined end to end is taken whole, from a click on any of them', () => {
    const s = sketchOf([
      { id: 'a', pts: [[0, 0], [10, 0]] },
      { id: 'b', pts: [[10, 0], [10, 10]] },
      { id: 'c', pts: [[10, 10], [20, 10]] },
    ]);
    expect(chainOfCurve(s, 'b')).toEqual(['a', 'b', 'c']);
    expect(chainOfCurve(s, 'a')).toEqual(['a', 'b', 'c']);
    expect(chainOfCurve(s, 'c')).toEqual(['a', 'b', 'c']);
  });

  it('a junction where a third curve meets stops the chain: each side is its own chain', () => {
    const s = sketchOf([
      { id: 'a', pts: [[0, 0], [10, 0]] },
      { id: 'b', pts: [[10, 0], [10, 10]] },
      { id: 'c', pts: [[10, 0], [20, 0]] },
    ]);
    expect(chainOfCurve(s, 'a')).toEqual(['a']);
    expect(chainOfCurve(s, 'b')).toEqual(['b']);
  });

  it('a closed loop is taken once round, from any of its curves', () => {
    const s = sketchOf([
      { id: 'a', pts: [[0, 0], [10, 0]] },
      { id: 'b', pts: [[10, 0], [10, 10]] },
      { id: 'c', pts: [[10, 10], [0, 10]] },
      { id: 'd', pts: [[0, 10], [0, 0]] },
    ]);
    expect(chainOfCurve(s, 'c').sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a circle is its own chain, and an unknown id is no chain', () => {
    const s = sketchOf([{ id: 'o', pts: [[0, 0], [5, 0], [0, 5], [-5, 0], [0, -5], [5, 0]] }]);
    expect(chainOfCurve(s, 'o')).toEqual(['o']);
    expect(chainOfCurve(s, 'nope')).toEqual([]);
  });
});

describe('pickPathTarget', () => {
  const sketches = [
    sketchOf([
      { id: 'a', pts: [[0, 0], [10, 0]] },
      { id: 'b', pts: [[10, 0], [10, 10]] },
    ]),
  ];
  // A ray straight down onto the XY plane at (x, y).
  const down = (x: number, y: number): { origin: [number, number, number]; dir: [number, number, number] } => ({ origin: [x, y, 100], dir: [0, 0, -1] });

  it('a click on a sketch curve picks that curve and its chain', () => {
    const r = down(5, 0);
    expect(pickPathTarget(sketches, [], r.origin, r.dir)).toEqual({ kind: 'sketch', sketchId: 'sk', curveId: 'a', chain: ['a', 'b'] });
    const r2 = down(10, 5);
    expect(pickPathTarget(sketches, [], r2.origin, r2.dir)).toMatchObject({ kind: 'sketch', curveId: 'b', chain: ['a', 'b'] });
  });

  it('a click well off the curves picks nothing', () => {
    const r = down(5, 3);
    expect(pickPathTarget(sketches, [], r.origin, r.dir)).toBeNull();
  });

  it('a click on a helix picks the helix, and the nearer of a helix and a curve wins', () => {
    const helices: HelixPolyline[] = [{ id: 'h1', points: [[0, 20, 0], [10, 20, 0], [10, 20, 5]] }];
    // A ray along -Z at (5, 20): the helix is 20 mm from the sketch curve, so only the helix is hit.
    const hit = pickPathTarget(sketches, helices, [5, 20, 100], [0, 0, -1]);
    expect(hit).toEqual({ kind: 'helix', helixId: 'h1' });
    expect(pickPathTarget(sketches, helices, [5, 0, 100], [0, 0, -1])).toMatchObject({ kind: 'sketch', curveId: 'a' });
  });

  it('a ray pointing away from the sketch does not pick it', () => {
    expect(pickPathTarget(sketches, [], [5, 0, -100], [0, 0, -1])).toBeNull();
  });
});

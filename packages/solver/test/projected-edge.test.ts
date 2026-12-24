// P8-07: a copied edge (projectedEdge) reaches the solver as a line whose two end points are pinned by fixed constraints to their
// projection (packages/document/src/regen/copied-edges.ts). The solver itself is unchanged; these tests pin down the behaviour
// the document relies on: a pinned end point stays exactly where it is set however far its start was, the pins take no DOF, and
// a pin that clashes with a sketch constraint is named by its id.

import { describe, expect, test } from 'vitest';
import { solveSketch } from '../src/solve';
import { loadPlanegcs } from '../src/planegcs';
import type { SketchEntity } from '../src/types';
import { con, line, pt, sketch } from './fixtures';

const modP = loadPlanegcs();
const at = (entity: string) => ({ entity, point: 'self' as const });

/** The pin the document adds for an end point of a copied edge: a fixed constraint with an id naming the point. */
const pin = (point: string) => con({ kind: 'fixed', point: at(point) }, `copy-pin:${point}`);

describe('copied edge: pinned end points', () => {
  test('a copied line whose end points are pinned keeps its projected coordinates', async () => {
    // The document overwrites the two placeholders with the projection before the solve; the solver then holds them.
    const withProjection = sketch([pt('a', -20, -10), pt('b', 20, -10), line('e', 'a', 'b')], [pin('a'), pin('b')]);
    const r = solveSketch(await modP, withProjection);
    expect(r.solved).toBe(true);
    expect(r.points['a']!.x).toBeCloseTo(-20, 12);
    expect(r.points['a']!.y).toBeCloseTo(-10, 12);
    expect(r.points['b']!.x).toBeCloseTo(20, 12);
    expect(r.points['b']!.y).toBeCloseTo(-10, 12);
    expect(r.dof).toBe(0);
  });

  test('pins take no DOF: a line with both ends pinned is fully defined, and an unpinned line is not', async () => {
    const pinned = solveSketch(await modP, sketch([pt('a', 0, 0), pt('b', 3, 4), line('e', 'a', 'b')], [pin('a'), pin('b')]));
    expect(pinned.dof).toBe(0);
    const free = solveSketch(await modP, sketch([pt('a', 0, 0), pt('b', 3, 4), line('e', 'a', 'b')], []));
    expect(free.dof).toBe(4);
  });

  test('a pin that clashes with a distance constraint is named by its id in the conflict', async () => {
    const entities: SketchEntity[] = [pt('a', -20, -10), pt('b', 20, -10), line('e', 'a', 'b')];
    // The copied edge is 40 mm long; a dimension of 50 mm on the same two points cannot hold with the pins.
    const dim = con({ kind: 'distance', a: at('a'), b: at('b'), value: 50 }, 'len50');
    const r = solveSketch(await modP, sketch(entities, [pin('a'), pin('b'), dim]));
    expect(r.status).toBe('over');
    expect(r.conflicting).toEqual(expect.arrayContaining(['len50']));
    expect(r.conflicting.some((id) => id.startsWith('copy-pin:'))).toBe(true);
  });

  test('two copied lines that share an end point hold it once: one pin, and the shared point takes no extra DOF', async () => {
    const entities: SketchEntity[] = [pt('a', -20, -10), pt('b', 20, -10), pt('c', 20, 10), line('e0', 'a', 'b'), line('e1', 'b', 'c')];
    const r = solveSketch(await modP, sketch(entities, [pin('a'), pin('b'), pin('c')]));
    expect(r.solved).toBe(true);
    expect(r.dof).toBe(0);
    expect(r.points['c']!.x).toBeCloseTo(20, 12);
    expect(r.points['c']!.y).toBeCloseTo(10, 12);
  });
});

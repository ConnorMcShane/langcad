// Exact conflict rules (ADR-009). A conflict is reported only when a rule proves it, and the named set is the minimal
// set for that rule. Each rule is exercised here on a hand-built case; the rounding and consistency cases check that
// the rules do not fire on sketches that are consistent.

import { describe, expect, test } from 'vitest';
import { loadPlanegcs } from '../src/planegcs';
import { findProof } from '../src/rules';
import { solveSketch } from '../src/solve';
import { con, line, pt, sketch } from './fixtures';
import type { PointSel, SketchConstraint, SketchEntity, SketchInput } from '../src/types';

const modP = loadPlanegcs();
const P = (id: string): PointSel => ({ entity: id, point: 'self' });

function proofOf(entities: SketchEntity[], cs: SketchConstraint[]) {
  return findProof(sketch(entities, cs));
}

describe('proofs name the minimal set for their rule', () => {
  test('size: two lengths for one segment', () => {
    const p = proofOf(
      [pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B')],
      [con({ kind: 'distance', a: P('A'), b: P('B'), value: 10 }, 'd10'), con({ kind: 'distance', a: P('A'), b: P('B'), value: 12 }, 'd12')],
    );
    expect(p?.rule).toBe('size');
    expect(p?.ids).toEqual(['d10', 'd12']);
  });

  test('direction: parallel and perpendicular', () => {
    const p = proofOf(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D')],
      [con({ kind: 'parallel', a: 'L1', b: 'L2' }, 'par'), con({ kind: 'perpendicular', a: 'L1', b: 'L2' }, 'perp')],
    );
    expect(p?.rule).toBe('direction');
    expect(p?.ids).toEqual(['par', 'perp']);
  });

  test('direction: horizontal and vertical on one line', () => {
    const p = proofOf([pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B')], [con({ kind: 'horizontal', line: 'L' }, 'h'), con({ kind: 'vertical', line: 'L' }, 'v')]);
    expect(p?.rule).toBe('direction');
    expect(p?.ids).toEqual(['h', 'v']);
  });

  test('direction2: two angles that differ by pi are caught when the mod-pi pass cannot see them', () => {
    const p = proofOf(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D')],
      [con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 6 }, 'a30'), con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 6 + Math.PI }, 'a210')],
    );
    expect(p?.rule).toBe('direction2');
    expect(p?.ids).toEqual(['a30', 'a210']);
  });

  test('direction: two different angles between the same lines', () => {
    const p = proofOf(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D')],
      [con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 6 }, 'a30'), con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 3 }, 'a60')],
    );
    expect(p?.ids).toEqual(['a30', 'a60']);
  });

  test('offset: a rectangle whose opposite sides have different lengths', () => {
    const p = proofOf(
      [pt('P0', 0, 0), pt('P1', 40, 0), pt('P2', 40, 30), pt('P3', 0, 30), line('s01', 'P0', 'P1'), line('s12', 'P1', 'P2'), line('s23', 'P2', 'P3'), line('s30', 'P3', 'P0')],
      [
        con({ kind: 'fixed', point: P('P0') }, 'fix'),
        con({ kind: 'horizontal', line: 's01' }, 'h01'),
        con({ kind: 'vertical', line: 's12' }, 'v12'),
        con({ kind: 'horizontal', line: 's23' }, 'h23'),
        con({ kind: 'vertical', line: 's30' }, 'v30'),
        con({ kind: 'distance', a: P('P0'), b: P('P1'), value: 40 }, 'w40'),
        con({ kind: 'distance', a: P('P2'), b: P('P3'), value: 30 }, 'w30'),
      ],
    );
    expect(p?.rule).toBe('offset');
    expect([...(p?.ids ?? [])].sort()).toEqual(['h01', 'v12', 'v30', 'w30', 'w40']);
  });

  test('offset: a distance shorter than a fixed horizontal offset', () => {
    const p = proofOf(
      [pt('A', 0, 0), pt('B', 20, 0), line('L', 'A', 'B')],
      [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'distance', a: P('A'), b: P('B'), value: 25 }, 'd25')],
    );
    expect(p?.ids).toEqual(['fA', 'fB', 'd25']);
  });

  test('triangle: 10, 10, 30 names all three distances', () => {
    const p = proofOf(
      [pt('a', 0, 0), pt('b', 10, 0), pt('c', 5, 5)],
      [con({ kind: 'distance', a: P('a'), b: P('b'), value: 10 }, 'ab'), con({ kind: 'distance', a: P('b'), b: P('c'), value: 10 }, 'bc'), con({ kind: 'distance', a: P('c'), b: P('a'), value: 30 }, 'ca')],
    );
    expect(p?.rule).toBe('triangle');
    expect(p?.ids).toEqual(['ab', 'bc', 'ca']);
  });

  test('disabled constraints take no part in a proof', () => {
    const p = proofOf(
      [pt('a', 0, 0), pt('b', 10, 0), pt('c', 5, 5)],
      [con({ kind: 'distance', a: P('a'), b: P('b'), value: 10 }, 'ab'), con({ kind: 'distance', a: P('b'), b: P('c'), value: 10 }, 'bc'),
        con({ kind: 'distance', a: P('c'), b: P('a'), value: 30 }, 'ca', false)],
    );
    expect(p).toBeNull();
  });
});

describe('no proof for consistent sketches, including rounding', () => {
  test('a distance repeated with rounding noise is not a conflict', () => {
    expect(
      proofOf([pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B')], [con({ kind: 'distance', a: P('A'), b: P('B'), value: 10 }, 'd1'), con({ kind: 'distance', a: P('A'), b: P('B'), value: 10 + 1e-12 }, 'd2')]),
    ).toBeNull();
  });

  test('a rectangle with equal opposite sides is consistent', () => {
    expect(
      proofOf(
        [pt('P0', 0, 0), pt('P1', 40, 0), pt('P2', 40, 30), pt('P3', 0, 30), line('s01', 'P0', 'P1'), line('s12', 'P1', 'P2'), line('s23', 'P2', 'P3'), line('s30', 'P3', 'P0')],
        [con({ kind: 'fixed', point: P('P0') }, 'fix'), con({ kind: 'horizontal', line: 's01' }, 'h01'), con({ kind: 'vertical', line: 's12' }, 'v12'),
          con({ kind: 'horizontal', line: 's23' }, 'h23'), con({ kind: 'vertical', line: 's30' }, 'v30'),
          con({ kind: 'distance', a: P('P0'), b: P('P1'), value: 40 }, 'w40'), con({ kind: 'distance', a: P('P2'), b: P('P3'), value: 40 }, 'w40b')],
      ),
    ).toBeNull();
  });

  test('a triangle of 10, 10, 19.999 is consistent', () => {
    expect(
      proofOf(
        [pt('a', 0, 0), pt('b', 10, 0), pt('c', 5, 5)],
        [con({ kind: 'distance', a: P('a'), b: P('b'), value: 10 }, 'ab'), con({ kind: 'distance', a: P('b'), b: P('c'), value: 10 }, 'bc'), con({ kind: 'distance', a: P('c'), b: P('a'), value: 19.999 }, 'ca')],
      ),
    ).toBeNull();
  });

  test('a fixed pair at its drawn distance, with that distance imposed, is consistent', () => {
    expect(
      proofOf(
        [pt('A', 0, 0), pt('B', 3, 4), line('L', 'A', 'B')],
        [con({ kind: 'fixed', point: P('A') }, 'fA'), con({ kind: 'fixed', point: P('B') }, 'fB'), con({ kind: 'distance', a: P('A'), b: P('B'), value: 5 }, 'd5')],
      ),
    ).toBeNull();
  });

  test('a loop of angles that closes exactly is consistent', () => {
    expect(
      proofOf(
        [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 3, 9), line('L2', 'C', 'D'), pt('E', 1, 1), pt('F', 4, 1), line('L3', 'E', 'F')],
        [con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 6 }, 'a12'), con({ kind: 'angle', a: 'L2', b: 'L3', value: Math.PI / 6 }, 'a23'), con({ kind: 'angle', a: 'L1', b: 'L3', value: Math.PI / 3 }, 'a13')],
      ),
    ).toBeNull();
  });
});

describe('solve results carry the proof', () => {
  test('a proved conflict is status over, solves nothing, and names the set', async () => {
    const mod = await modP;
    const s: SketchInput = sketch(
      [pt('A', 0, 0), pt('B', 10, 0), pt('C', 5, 5)],
      [con({ kind: 'distance', a: P('A'), b: P('B'), value: 10 }, 'dab'), con({ kind: 'distance', a: P('B'), b: P('C'), value: 10 }, 'dbc'), con({ kind: 'distance', a: P('C'), b: P('A'), value: 30 }, 'dca')],
    );
    const r = solveSketch(mod, s);
    expect(r.status).toBe('over');
    expect(r.solved).toBe(false);
    expect(r.conflicting).toEqual(['dab', 'dbc', 'dca']);
    expect(r.suspects).toEqual([]);
    expect(r.diagnostics.map((d) => d.code)).toContain('conflict');
    expect(r.diagnostics.find((d) => d.code === 'conflict')?.message).not.toMatch(/likely/);
  });

  test('a failed solve names suspects only as likely causes', async () => {
    const mod = await modP;
    // A consistent sketch that the solver can be stopped on at once: the time limit stops it before any call.
    const s = sketch([pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B')], [con({ kind: 'distance', a: P('A'), b: P('B'), value: 10 }, 'd10')]);
    const r = solveSketch(mod, s, { budgetMs: -1 });
    expect(r.status).toBe('failed');
    expect(r.conflicting).toEqual([]);
    expect(r.diagnostics.map((d) => d.code)).not.toContain('conflict');
    // Its own code, so that a stop at the time limit is never taken for a true failure to converge.
    expect(r.diagnostics.find((d) => d.code === 'time-limit')?.message).toMatch(/time limit/);
    expect(r.diagnostics.map((d) => d.code)).not.toContain('not-converged');
  });
});

describe('point-to-line distances', () => {
  test('two distances from one point to one line are a conflict', () => {
    const p = proofOf(
      [pt('A', 0, 0), pt('B', 10, 0), line('L', 'A', 'B'), pt('P', 5, 4)],
      [con({ kind: 'distance', a: P('P'), line: 'L', value: 4 }, 'pl4'), con({ kind: 'distance', a: P('P'), line: 'L', value: 6 }, 'pl6')],
    );
    expect(p?.rule).toBe('size');
    expect(p?.ids).toEqual(['pl4', 'pl6']);
  });
});

describe('angles that meet exactly', () => {
  test('a perpendicular and an angle of pi/2 between the same lines are consistent', () => {
    expect(
      proofOf(
        [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 0, 9), line('L2', 'C', 'D')],
        [con({ kind: 'perpendicular', a: 'L1', b: 'L2' }, 'perp'), con({ kind: 'angle', a: 'L1', b: 'L2', value: Math.PI / 2 }, 'ang90')],
      ),
    ).toBeNull();
  });
});

// Regression (round 4 review, reviewer's repro seed 993001 + 400). Two fixed points, a distance between a third point and
// one of them, and a vertical distance from the third point to the other. Forced y of the third point is 3916.94, which
// is 928.25 above the first fixed point; the distance allows 900.12. Named set must be exactly these four constraints,
// and each must be needed. The coordinates are the geometry the solver received, before any start perturbation.
describe('regression: a named set proves itself', () => {
  const entities = (): SketchEntity[] => [
    pt('p3', 1570.82905102529, 2988.6873998640854),
    pt('p4', 1616.2340208984206, 3841.251990942049),
    pt('p9', 2713.079869838998, 2950.956453996506),
  ];
  const cons = (): SketchConstraint[] => [
    con({ kind: 'distance', a: P('p3'), b: P('p4'), value: 900.1216971143288 }, 'c2'),
    con({ kind: 'fixed', point: P('p3') }, 'c3'),
    con({ kind: 'verticalDistance', a: P('p4'), b: P('p9'), value: -965.9844241273247 }, 'c8'),
    con({ kind: 'fixed', point: P('p9') }, 'c11'),
  ];

  test('the forced offset exceeds the distance, so the four constraints cannot all hold', () => {
    const y4 = 2950.956453996506 + 965.9844241273247; // p9.y plus the vertical distance: forced y of p4
    const dy = Math.abs(y4 - 2988.6873998640854); // p3.y
    expect(dy).toBeGreaterThan(900.1216971143288);
  });

  test('the proof names exactly the four constraints', () => {
    const p = proofOf(entities(), cons());
    expect(p?.rule).toBe('offset');
    expect([...(p?.ids ?? [])].sort()).toEqual(['c11', 'c2', 'c3', 'c8']);
  });

  test('the named set proves itself and removing any one constraint removes the proof', () => {
    const named = cons();
    expect(proofOf(entities(), named)?.ids.length).toBe(4);
    for (const c of named) {
      expect(proofOf(entities(), named.filter((x) => x.id !== c.id))).toBeNull();
    }
  });

  test('solve reports over with the same named set', async () => {
    const mod = await modP;
    const r = solveSketch(mod, { entities: entities(), constraints: cons() } as never);
    expect(r.status).toBe('over');
    expect([...r.conflicting].sort()).toEqual(['c11', 'c2', 'c3', 'c8']);
  });
});

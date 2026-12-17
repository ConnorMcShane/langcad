// P3-03c with the real planegcs solver, in Node: a changed fillet radius moves the two arcs and their cut ends, and the outer
// corners of the unsized rectangle stay where they were. No relation is added to the sketch: the plan holds the points that
// do not move, and the document keeps its own constraints. The production SketchSolverAdapter is used.
import { afterAll, describe, expect, it } from 'vitest';
import { addFeature, emptyDocument, Regenerator, type ModelDocument, type RegenResult, type SketchFeature } from '@cad/document';
import { FakeKernel } from '@cad/document/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { SketchSolverAdapter } from './sketch-solver-adapter';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];

const adapter = new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {}));
afterAll(() => adapter.dispose?.());

/**
 * The 40 x 40 square (-30,-20) to (10,20), with a fillet of radius r at its top-right and bottom-left corners, laid out as the
 * corner edit lays them out: each line starts or ends at a cut point, and each arc is tangent to its two lines.
 */
function filletedSquare(r: number): { ents: Ent[]; cons: Con[] } {
  const ents: Ent[] = [
    { id: 'tl', kind: 'point', x: -30, y: 20 },
    { id: 'br', kind: 'point', x: 10, y: -20 },
    { id: 'tc', kind: 'point', x: 10 - r, y: 20 },
    { id: 'rc', kind: 'point', x: 10, y: 20 - r },
    { id: 'bc', kind: 'point', x: -30 + r, y: -20 },
    { id: 'lc', kind: 'point', x: -30, y: -20 + r },
    { id: 'c1', kind: 'point', x: 10 - r, y: 20 - r },
    { id: 'c2', kind: 'point', x: -30 + r, y: -20 + r },
    { id: 'top', kind: 'line', start: 'tl', end: 'tc' },
    { id: 'right', kind: 'line', start: 'br', end: 'rc' },
    { id: 'bottom', kind: 'line', start: 'bc', end: 'br' },
    { id: 'left', kind: 'line', start: 'lc', end: 'tl' },
    { id: 'arc1', kind: 'arc', center: 'c1', start: 'rc', end: 'tc' },
    { id: 'arc2', kind: 'arc', center: 'c2', start: 'lc', end: 'bc' },
  ];
  const cons: Con[] = [
    { id: 'kh-top', enabled: true, constraint: { kind: 'horizontal', line: 'top' } },
    { id: 'kv-right', enabled: true, constraint: { kind: 'vertical', line: 'right' } },
    { id: 'kh-bottom', enabled: true, constraint: { kind: 'horizontal', line: 'bottom' } },
    { id: 'kv-left', enabled: true, constraint: { kind: 'vertical', line: 'left' } },
    { id: 't1', enabled: true, constraint: { kind: 'tangent', a: 'arc1', b: 'top' } },
    { id: 't2', enabled: true, constraint: { kind: 'tangent', a: 'arc1', b: 'right' } },
    { id: 't3', enabled: true, constraint: { kind: 'tangent', a: 'arc2', b: 'bottom' } },
    { id: 't4', enabled: true, constraint: { kind: 'tangent', a: 'arc2', b: 'left' } },
    { id: 'rad', enabled: true, constraint: { kind: 'radius', entity: 'arc1', value: { expr: `${r} mm` } } },
    { id: 'eq', enabled: true, constraint: { kind: 'equal', a: 'arc1', b: 'arc2' } },
  ];
  return { ents, cons };
}

function doc(r: number): ModelDocument {
  const { ents, cons } = filletedSquare(r);
  return addFeature(emptyDocument('doc-p3-03c', 'P3-03c corner hold'), {
    id: 's1',
    name: 'Sketch 1',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities: ents,
    constraints: cons,
  });
}

function sketchPoints(run: RegenResult): Record<string, { x: number; y: number }> {
  const sk = run.sketches.get('s1');
  if (!sk) throw new Error(`no sketch output: ${run.status}`);
  return sk.points;
}

describe("P3-03c: the sketch reports its own dof, defined state and redundancy, not the hold plan's (real solver)", () => {
  it('after the size is entered, and after a radius change, dof and mobility equal those of the sketch without helpers', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: adapter });
    for (const [label, run] of [
      ['size entered (first solve, sizes are new)', () => regen.regenerate(doc(8), { generation: 1 })],
      ['radius 8 to 12', () => regen.regenerate(doc(12), { generation: 2 })],
    ] as const) {
      const result = (await run()).current;
      const sk = result.sketches.get('s1');
      if (!sk) throw new Error(`${label}: no sketch output`);
      // The sketch's own request has no helper constraints, so a plain solve of it is the sketch's answer.
      if (!sk.request) throw new Error(`${label}: no request on the sketch output`);
      const plain = await adapter.solve(sk.request);
      expect(sk.dof, `${label}: dof`).toBe(plain.dof);
      expect(sk.mobility, `${label}: mobility`).toEqual(plain.mobility);
      expect(sk.redundant, `${label}: redundant`).toEqual(plain.redundant);
      expect(sk.dof, `${label}: a plate with a free outer side is not fully defined`).toBeGreaterThan(0);
    }
  });
});

describe('P3-03c: a changed fillet radius holds the outer sides (real solver)', () => {
  it('radius 8 to 12: the outer corners stay, and the arcs move to the new radius', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: adapter });
    const before = sketchPoints((await regen.regenerate(doc(8), { generation: 1 })).current);
    const after = sketchPoints((await regen.regenerate(doc(12), { generation: 2 })).current);
    for (const k of ['tl', 'br']) {
      expect(Math.abs(after[k]!.x - before[k]!.x), `${k} x`).toBeLessThan(1e-3);
      expect(Math.abs(after[k]!.y - before[k]!.y), `${k} y`).toBeLessThan(1e-3);
    }
    // The arc centres sit one radius in from the outer sides: (10 - r, 20 - r) and (-30 + r, -20 + r).
    expect(Math.abs(after.c1!.x - (10 - 12))).toBeLessThan(1e-3);
    expect(Math.abs(after.c1!.y - (20 - 12))).toBeLessThan(1e-3);
    expect(Math.abs(after.c2!.x - (-30 + 12))).toBeLessThan(1e-3);
    expect(Math.abs(after.c2!.y - (-20 + 12))).toBeLessThan(1e-3);
  });

  it('a fresh regenerator on the changed sketch solves it to the same corners (the stored shape is a fixed point)', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: adapter });
    const changed = sketchPoints((await regen.regenerate(doc(12), { generation: 1 })).current);
    const again = sketchPoints((await new Regenerator({ kernel: new FakeKernel(), solver: adapter }).regenerate(doc(12), { generation: 1 })).current);
    for (const k of ['tl', 'br', 'c1', 'c2']) {
      expect(Math.abs(again[k]!.x - changed[k]!.x), `${k} x`).toBeLessThan(1e-6);
      expect(Math.abs(again[k]!.y - changed[k]!.y), `${k} y`).toBeLessThan(1e-6);
    }
  });
});

// ADR-013 with the real planegcs solver, in Node: a copy of a circle or an arc follows the radius of its original when the
// original's radius changes, through the solve itself (helpers on one ray), not from a stored number. The document-level
// tests use the fake solver; these use the production SketchSolverAdapter over the in-process solver endpoint.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addFeature, emptyDocument, Regenerator, type ModelDocument, type Parameter, type RegenResult, type SketchFeature } from '@cad/document';
import { FakeKernel } from '@cad/document/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { SketchSolverAdapter } from './sketch-solver-adapter';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];

const adapter = new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {}));
afterAll(() => adapter.dispose?.());

function doc(entities: Ent[], constraints: Con[], parameters: Parameter[] = []): ModelDocument {
  const base = emptyDocument('doc-offset-radius', 'Offset radius real solver');
  return addFeature({ ...base, parameters }, {
    id: 's1',
    name: 'Sketch 1',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities,
    constraints,
  });
}

// One regenerator per test, as the app has one: the sketch's previous solve is the one a size is changed from.
let regen: Regenerator;
let generation = 0;
beforeEach(() => {
  regen = new Regenerator({ kernel: new FakeKernel(), solver: adapter });
});
async function solve(d: ModelDocument) {
  const run = (await regen.regenerate(d, { generation: ++generation })).current as RegenResult;
  const sk = run.sketches.get('s1');
  if (!sk) throw new Error(`no sketch: ${run.status}`);
  return { status: sk.status, redundant: sk.redundant, radii: sk.radii ?? {} };
}

/** A hole about the origin: the original circle `O` of radius 5, and its copy `I` 2 mm outside (radius 7 drawn). */
function hole(): { ents: Ent[]; cons: Con[] } {
  return {
    ents: [
      { id: 'oc', kind: 'point', x: 0, y: 0 },
      { id: 'O', kind: 'circle', center: 'oc', radius: 5 },
      { id: 'ic', kind: 'point', x: 0, y: 0 },
      { id: 'I', kind: 'circle', center: 'ic', radius: 7 },
    ],
    cons: [{ id: 'off', enabled: true, constraint: { kind: 'offset', pairs: [{ original: 'O', copy: 'I', side: -1 }], value: { expr: '2 mm' } } }],
  };
}

describe('ADR-013, real solver: a copy follows its original circle', () => {
  it('a radius size on the hole, 5 to 9 mm: the copy is 11 at once', async () => {
    const h = hole();
    const first = await solve(doc(h.ents, h.cons));
    expect(first.status).toBe('solved');
    expect(first.radii['I']).toBeCloseTo(7, 4);
    const sized = await solve(doc(h.ents, [...h.cons, { id: 'rsz', enabled: true, constraint: { kind: 'radius', entity: 'O', value: { expr: '9 mm' } } }]));
    expect(sized.status).toBe('solved');
    expect(sized.redundant).toEqual([]);
    expect(sized.radii['O']).toBeCloseTo(9, 4);
    expect(sized.radii['I']).toBeCloseTo(11, 4);
  });

  it('a diameter size of 18 mm (radius 9): the copy is 11', async () => {
    const h = hole();
    await solve(doc(h.ents, h.cons));
    const sized = await solve(doc(h.ents, [...h.cons, { id: 'dsz', enabled: true, constraint: { kind: 'diameter', entity: 'O', value: { expr: '18 mm' } } }]));
    expect(sized.status).toBe('solved');
    expect(sized.radii['I']).toBeCloseTo(11, 4);
  });

  it('a named radius: the parameter bigr is 4.5 mm, then 6.5 mm, and the copy is 6.5 then 8.5', async () => {
    const h = hole();
    const withSize = (v: string) =>
      doc(h.ents, [...h.cons, { id: 'rn', enabled: true, constraint: { kind: 'radius', entity: 'O', value: { expr: 'bigr' } } }], [
        { id: 'bigr', name: 'bigr', kind: 'length', expr: v, scope: { kind: 'global' } } as Parameter,
      ]);
    const a = await solve(withSize('4.5 mm'));
    expect(a.status).toBe('solved');
    expect(a.radii['I']).toBeCloseTo(6.5, 4);
    const b = await solve(withSize('6.5 mm'));
    expect(b.status).toBe('solved');
    expect(b.radii['O']).toBeCloseTo(6.5, 4);
    expect(b.radii['I']).toBeCloseTo(8.5, 4);
  });

  it('the distance changes too: the copy is 2 mm outside its original at 5 and 3 mm, and the original stays at 5', async () => {
    const h = hole();
    const first = await solve(doc(h.ents, h.cons));
    expect(first.radii['I']).toBeCloseTo(7, 4);
    const moved = await solve(doc(h.ents, [{ id: 'off', enabled: true, constraint: { kind: 'offset', pairs: [{ original: 'O', copy: 'I', side: -1 }], value: { expr: '3 mm' } } }]));
    expect(moved.status).toBe('solved');
    expect(moved.radii['O']).toBeCloseTo(5, 4);
    expect(moved.radii['I']).toBeCloseTo(8, 4);
  });
});

describe('ADR-013, real solver: a copy arc follows its original arc', () => {
  it('an arc of radius 5 with its copy 2 mm inwards (radius 3); the arc sized to 8: the copy is 6', async () => {
    const ents: Ent[] = [
      { id: 'ac', kind: 'point', x: 0, y: 0 },
      { id: 'as', kind: 'point', x: 5, y: 0 },
      { id: 'ae', kind: 'point', x: 0, y: 5 },
      { id: 'A', kind: 'arc', center: 'ac', start: 'as', end: 'ae' },
      { id: 'bc', kind: 'point', x: 0, y: 0 },
      { id: 'bs', kind: 'point', x: 3, y: 0 },
      { id: 'be', kind: 'point', x: 0, y: 3 },
      { id: 'B', kind: 'arc', center: 'bc', start: 'bs', end: 'be' },
    ];
    const cons: Con[] = [{ id: 'off', enabled: true, constraint: { kind: 'offset', pairs: [{ original: 'A', copy: 'B', side: 1 }], value: { expr: '2 mm' } } }];
    const first = await solve(doc(ents, cons));
    expect(first.status).toBe('solved');
    expect(first.radii['B']).toBeCloseTo(3, 4);
    const sized = await solve(doc(ents, [...cons, { id: 'asz', enabled: true, constraint: { kind: 'radius', entity: 'A', value: { expr: '8 mm' } } }]));
    expect(sized.status).toBe('solved');
    expect(sized.radii['B']).toBeCloseTo(6, 4);
  });
});

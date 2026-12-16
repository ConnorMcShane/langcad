// P3-03b at the document level: a size's label offset is stored on its constraint, survives a save and a load, and is
// presentation only. A label-only change makes no kernel call and no solver call, so it rebuilds no solid; a size change
// still rebuilds (the control). A document written before labels existed opens and regenerates unchanged.

import { describe, expect, it } from 'vitest';
import { addFeature, addParameter } from '../src/edit/commands';
import { Regenerator, type RegenResult } from '../src/regen';
import { emptyDocument } from '../src/samples/block-part';
import { migrateDocument } from '../src/schema/migrate';
import { type Feature, type ModelDocument, type SketchConstraint, type SketchEntity } from '../src/schema/types';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';

const GLOBAL = { kind: 'global' } as const;
const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self') => ({ entity, point });

/** A 100 x 60 plate with a circle of radius 5 whose centre is 10 mm from the left edge and 15 mm from the bottom, cut by f1. */
function plate(): ModelDocument {
  const entities: SketchEntity[] = [
    { id: 'ep1', kind: 'point', x: 0, y: 0 },
    { id: 'ep2', kind: 'point', x: 100, y: 0 },
    { id: 'ep3', kind: 'point', x: 100, y: 60 },
    { id: 'ep4', kind: 'point', x: 0, y: 60 },
    { id: 'e1', kind: 'line', start: 'ep1', end: 'ep2' },
    { id: 'e2', kind: 'line', start: 'ep2', end: 'ep3' },
    { id: 'e3', kind: 'line', start: 'ep3', end: 'ep4' },
    { id: 'e4', kind: 'line', start: 'ep4', end: 'ep1' },
    { id: 'hc', kind: 'point', x: 10, y: 15 },
    { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
  ];
  const constraints: SketchConstraint[] = [
    { id: 'k_fix', enabled: true, constraint: { kind: 'fixed', point: P('ep1') } },
    { id: 'k_h1', enabled: true, constraint: { kind: 'horizontal', line: 'e1' } },
    { id: 'k_v2', enabled: true, constraint: { kind: 'vertical', line: 'e2' } },
    { id: 'k_h3', enabled: true, constraint: { kind: 'horizontal', line: 'e3' } },
    { id: 'k_v4', enabled: true, constraint: { kind: 'vertical', line: 'e4' } },
    { id: 'k_w', enabled: true, constraint: { kind: 'horizontalDistance', a: P('ep1'), b: P('ep2'), value: { expr: '100 mm' } } },
    { id: 'k_h', enabled: true, constraint: { kind: 'verticalDistance', a: P('ep2'), b: P('ep3'), value: { expr: '60 mm' } } },
    { id: 'k_d', enabled: true, constraint: { kind: 'diameter', entity: 'hole', value: { expr: '10 mm' } } },
    { id: 'k_left', enabled: true, constraint: { kind: 'distanceToLine', a: P('hc'), line: 'e4', value: { expr: '10 mm' } } },
    { id: 'k_bottom', enabled: true, constraint: { kind: 'distanceToLine', a: P('hc'), line: 'e1', value: { expr: '15 mm' } } },
  ];
  let d = emptyDocument('doc-p3-03b', 'P3-03b plate');
  d = addFeature(d, { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities, constraints });
  d = addFeature(d, {
    id: 'f1',
    name: 'Extrude 1',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [['hole']] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: '5 mm' } },
    operation: 'newBody',
  });
  return d;
}

/** The same document with one constraint's size or label replaced, and nothing else changed. */
function withConstraint(d: ModelDocument, id: string, change: (c: SketchConstraint) => SketchConstraint): ModelDocument {
  return {
    ...d,
    features: d.features.map((f: Feature) =>
      f.kind === 'sketch' ? { ...f, constraints: f.constraints.map((c) => (c.id === id ? change(c) : c)) } : f,
    ),
  };
}

function constraintOf(d: ModelDocument, id: string): SketchConstraint {
  const f = d.features.find((x) => x.kind === 'sketch');
  if (!f || f.kind !== 'sketch') throw new Error('no sketch');
  return f.constraints.find((c) => c.id === id)!;
}

function fresh() {
  const kernel = new FakeKernel();
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  return { kernel, regen };
}

async function regenerate(regen: Regenerator, kernel: FakeKernel, doc: ModelDocument, gen: number) {
  const before = kernel.calls.length;
  const run = await regen.regenerate(doc, { generation: gen });
  return { run: run.current as RegenResult, kernelOps: kernel.calls.slice(before) };
}

describe('P3-03b: a size label is presentation, stored on its constraint, and moving it rebuilds nothing', () => {
  it('a label-only change makes no kernel call and no solver call; the sketch and the solid are the same', async () => {
    const { kernel, regen } = fresh();
    const base = plate();
    const first = await regenerate(regen, kernel, base, 1);
    expect(first.kernelOps.length).toBeGreaterThan(0);
    const before = first.run;

    const moved = withConstraint(base, 'k_left', (c) => ({ ...c, labelOffset: { dx: 6, dy: -4 } }));
    const second = await regenerate(regen, kernel, moved, 2);
    expect(second.kernelOps).toEqual([]);
    expect(second.run.status).toBe('ok');
    // Nothing is dirty: the sketch and the extrude keep their keys, so no feature is evaluated again.
    expect(second.run.stats.dirty).toBe(0);
    expect(second.run.stats.recomputed).toEqual([]);
    expect(second.run.stats.kernelCalls).toBe(0);
    expect(second.run.stats.solverCalls).toBe(0);
    expect(JSON.stringify(second.run.sketches.get('s1'))).toBe(JSON.stringify(before.sketches.get('s1')));
  });

  it('control: a size change does rebuild the solid, so the no-rebuild result above is a real test', async () => {
    const { kernel, regen } = fresh();
    await regenerate(regen, kernel, plate(), 1);
    const resized = withConstraint(plate(), 'k_left', (c) => ({ ...c, constraint: { kind: 'distanceToLine', a: P('hc'), line: 'e4', value: { expr: '20 mm' } } }));
    const run = await regenerate(regen, kernel, resized, 2);
    expect(run.kernelOps.length).toBeGreaterThan(0);
    expect(run.run.stats.recomputed).toContain('f1');
  });

  it('the label offset is on the constraint beside its kind, and survives save and load', () => {
    const moved = withConstraint(plate(), 'k_left', (c) => ({ ...c, labelOffset: { dx: 6, dy: -4 } }));
    const loaded = migrateDocument(JSON.parse(JSON.stringify(moved)));
    expect(constraintOf(loaded, 'k_left')).toMatchObject({ labelOffset: { dx: 6, dy: -4 }, constraint: { kind: 'distanceToLine' } });
    // A label is never part of the constraint's kind: the solver's view of the size is unchanged.
    expect(constraintOf(loaded, 'k_left').constraint).toEqual(constraintOf(moved, 'k_left').constraint);
  });

  it('a document written before labels existed has no label, opens, and regenerates as before', async () => {
    const old = JSON.parse(JSON.stringify(plate()));
    const loaded = migrateDocument(old);
    expect(constraintOf(loaded, 'k_left')).not.toHaveProperty('labelOffset');
    const { kernel, regen } = fresh();
    const run = await regenerate(regen, kernel, loaded, 1);
    expect(run.run.status).toBe('ok');
    expect(run.kernelOps.length).toBeGreaterThan(0);
  });

  it('parameters are not touched by a label change: the named-size expression still reads its value', () => {
    let d = plate();
    d = addParameter(d, { id: 'p_w', name: 'hole_x', kind: 'length', expr: '10 mm', scope: GLOBAL });
    const moved = withConstraint(d, 'k_left', (c) => ({ ...c, labelOffset: { dx: 0, dy: 3 } }));
    expect(constraintOf(moved, 'k_left').constraint).toMatchObject({ value: { expr: '10 mm' } });
  });
});

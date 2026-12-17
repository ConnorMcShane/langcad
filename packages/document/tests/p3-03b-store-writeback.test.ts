// P3-03b persistence: a parameter edit that moves a sketch writes the solved positions into the sketch in the same undo step.
// Without that, the document stores the old positions, and a reload (a new store, no earlier solve) solves from them and the
// free plate can slide. The fake solver is least squares: positions agree with the exact values to about 2e-6.

import { describe, expect, it } from 'vitest';
import { addFeature } from '../src/edit/commands';
import { DocumentStore } from '../src/store/document-store';
import { Regenerator, type RegenResult } from '../src/regen';
import { serializeProject } from '../src/persistence/envelope';
import { sampleDocument } from '../src/testing/fixtures';
import type { SketchSolver, SolveOptions, SolveRequest, SolveResult } from '../src/contracts/solver';

/**
 * Counts the solver calls a store makes: the write-back's dry run and the commit's own regeneration each solve a sketch. A
 * sketch whose sizes changed takes two calls each time: the hold plan's solve, then the sketch's own answer without helpers
 * (so dof, defined state and redundancy are the sketch's). Both counts below are exact on purpose.
 */
class CountingSolver implements SketchSolver {
  calls = 0;
  constructor(private readonly inner: SketchSolver) {}
  solve(request: SolveRequest, options?: SolveOptions): Promise<SolveResult> {
    this.calls++;
    return this.inner.solve(request, options);
  }
  dispose(): Promise<void> {
    return this.inner.dispose();
  }
}
import { emptyDocument } from '../src/samples/block-part';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import type { ModelDocument, SketchFeature } from '../src/schema/types';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];
const TOL = 1e-5;

function plateWithSizedHole(gapExpr: string): ModelDocument {
  const ents: Ent[] = [
    { id: 'ep1', kind: 'point', x: -30, y: -24 },
    { id: 'ep2', kind: 'point', x: 30, y: -24 },
    { id: 'ep3', kind: 'point', x: 30, y: 24 },
    { id: 'ep4', kind: 'point', x: -30, y: 24 },
    { id: 'e1', kind: 'line', start: 'ep1', end: 'ep2' },
    { id: 'e2', kind: 'line', start: 'ep2', end: 'ep3' },
    { id: 'e3', kind: 'line', start: 'ep3', end: 'ep4' },
    { id: 'e4', kind: 'line', start: 'ep4', end: 'ep1' },
    { id: 'hc', kind: 'point', x: -15, y: 0 },
    { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
  ];
  const cons: Con[] = [
    { id: 'kh1', enabled: true, constraint: { kind: 'horizontal', line: 'e1' } },
    { id: 'kv2', enabled: true, constraint: { kind: 'vertical', line: 'e2' } },
    { id: 'kh3', enabled: true, constraint: { kind: 'horizontal', line: 'e3' } },
    { id: 'kv4', enabled: true, constraint: { kind: 'vertical', line: 'e4' } },
    { id: 'kgap', enabled: true, constraint: { kind: 'distanceToLine', a: { entity: 'hc', point: 'self' }, line: 'e4', value: { expr: gapExpr } } },
  ];
  const base = { ...emptyDocument('doc-p3-03b-writeback', 'writeback'), parameters: [{ id: 'gap', name: 'gap', kind: 'length' as const, expr: '12 mm', scope: { kind: 'global' as const } }] };
  return addFeature(base, { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities: ents, constraints: cons });
}

/** A store opened on a saved document, as the app does: the load solves the sketch, so a later edit has a previous solve. */
async function opened(doc: ModelDocument): Promise<DocumentStore> {
  const store = new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document: doc });
  await store.load(serializeProject(doc, '2026-01-01T00:00:00.000Z'));
  return store;
}

const setGap = (expr: string) => (doc: ModelDocument): ModelDocument => ({ ...doc, parameters: doc.parameters.map((p) => (p.name === 'gap' ? { ...p, expr } : p)) });

function sketchOf(doc: ModelDocument): SketchFeature {
  const f = doc.features.find((x) => x.id === 's1');
  if (!f || f.kind !== 'sketch') throw new Error('no sketch');
  return f;
}

function at(doc: ModelDocument, id: string): { x: number; y: number } {
  const e = sketchOf(doc).entities.find((x) => x.id === id);
  if (!e || e.kind !== 'point') throw new Error(`no point ${id}`);
  return { x: e.x, y: e.y };
}

describe('P3-03b persistence: a parameter edit stores the solved sketch', () => {
  it('an edit that adds a sketch with a named size stores its solution: the circle is where the solver puts it', async () => {
    // The fixture stores the circle at 15 mm from the edge; the store must write the solver's position back. A reload solves
    // the stored document again, so the stored position must be a fixed point of the solver: a plain solve of it returns it.
    const solver = new CountingSolver(new FakeSolver());
    const store = new DocumentStore({ kernel: new FakeKernel(), solver, document: emptyDocument('doc-p3-03b-first', 'first') });
    await store.apply('Add plate', 'user', () => plateWithSizedHole('gap'));
    expect(solver.calls).toBe(2);
    expect(Math.abs(at(store.document, 'hc').x - -15)).toBeGreaterThan(1e-3);
    const again = (await new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() }).regenerate(store.document, { generation: 1 })).current.sketches.get('s1')!.points;
    expect(Math.abs(again.hc!.x - at(store.document, 'hc').x)).toBeLessThan(1e-6);
    expect(Math.abs(at(store.document, 'ep1').x + 30)).toBeLessThan(TOL);
  });

  it('an edit that adds a sketch with plain sizes commits at once: one solve, the commit regeneration', async () => {
    const solver = new CountingSolver(new FakeSolver());
    const store = new DocumentStore({ kernel: new FakeKernel(), solver, document: emptyDocument('doc-p3-03b-plain', 'plain') });
    await store.apply('Add plate', 'user', () => plateWithSizedHole('12 mm'));
    expect(solver.calls).toBe(2);
  });

  it('two edits started one after the other, before the first is committed: both apply, in order, one undo step each', async () => {
    const store = await opened(plateWithSizedHole('gap'));
    const first = store.apply('Gap 14', 'user', setGap('14 mm'));
    const second = store.apply('Gap 16', 'user', setGap('16 mm'));
    await Promise.all([first, second]);
    const expr = () => store.document.parameters.find((p) => p.name === 'gap')?.expr;
    expect(expr()).toBe('16 mm');
    expect(Math.abs(at(store.document, 'hc').x + 14)).toBeLessThan(TOL);
    await store.undo();
    expect(expr()).toBe('14 mm');
    await store.undo();
    expect(expr()).toBe('12 mm');
  });

  it('a solver that rejects: the edit is kept, and the regeneration says the sketch failed', async () => {
    const failing: SketchSolver = {
      solve: () => Promise.reject(new Error('solver unavailable')),
      dispose: () => Promise.resolve(),
    };
    const store = new DocumentStore({ kernel: new FakeKernel(), solver: failing, document: plateWithSizedHole('gap') });
    const run = await store.apply('Set gap', 'user', setGap('20 mm'));
    expect(store.document.parameters.find((p) => p.name === 'gap')?.expr).toBe('20 mm');
    expect(store.canUndo).toBe(true);
    expect(run?.current.status).toBe('failed');
  });

  it('an edit on a document with a sketch solves the sketch once: the commit, whose solution is written into the same step', async () => {
    const solver = new CountingSolver(new FakeSolver());
    const store = new DocumentStore({ kernel: new FakeKernel(), solver, document: plateWithSizedHole('gap') });
    await store.load(serializeProject(plateWithSizedHole('gap'), '2026-01-01T00:00:00.000Z'));
    solver.calls = 0;
    await store.apply('Set gap', 'user', setGap('20 mm'));
    expect(solver.calls).toBe(2);
  });

  it('the edit is committed before its solve finishes: the parameter is changed at once', async () => {
    const store = await opened(plateWithSizedHole('gap'));
    const pending = store.apply('Set gap', 'user', setGap('20 mm'));
    expect(store.document.parameters.find((p) => p.name === 'gap')?.expr).toBe('20 mm');
    await pending;
  });

  it('a preview made while an edit is being solved still commits: the write-back does not replace the document under it', async () => {
    const store = await opened(plateWithSizedHole('gap'));
    const edit = store.apply('Set gap', 'user', setGap('20 mm'));
    const preview = await store.preview('AI: 16 mm', 'ai', setGap('16 mm'));
    await edit;
    expect(preview).not.toBeNull();
    await store.commit(preview!.id);
    expect(store.document.parameters.find((p) => p.name === 'gap')?.expr).toBe('16 mm');
    expect(store.undoLabels()).toHaveLength(2);
  });

  it('after the solve, the write-back is one undo step: undo returns the 12 mm shape', async () => {
    const store = await opened(plateWithSizedHole('gap'));
    const before = at(store.document, 'hc').x;
    await store.apply('Set gap', 'user', setGap('20 mm'));
    expect(Math.abs(at(store.document, 'hc').x - before)).toBeGreaterThan(1e-3);
    await store.undo();
    expect(store.document.parameters.find((p) => p.name === 'gap')?.expr).toBe('12 mm');
    expect(store.undoLabels()).toHaveLength(0);
    expect(store.canRedo).toBe(true);
    await store.redo();
    expect(store.document.parameters.find((p) => p.name === 'gap')?.expr).toBe('20 mm');
  });

  it('the gap 12 -> 20 with the sketch closed: the stored plate keeps its corners and the hole sits 20 mm from the edge', async () => {
    const store = await opened(plateWithSizedHole('gap'));
    await store.apply('Set gap', 'user', setGap('20 mm'));
    const doc = store.document;
    expect(Math.abs(at(doc, 'ep1').x + 30)).toBeLessThan(TOL);
    expect(Math.abs(at(doc, 'ep1').y + 24)).toBeLessThan(TOL);
    expect(Math.abs(at(doc, 'ep3').x - 30)).toBeLessThan(TOL);
    expect(Math.abs(at(doc, 'ep3').y - 24)).toBeLessThan(TOL);
    expect(Math.abs(at(doc, 'hc').x + 10)).toBeLessThan(TOL);
  });

  it('a new store on the saved document (no earlier solve, as after a reload) solves to the same shape', async () => {
    const first = await opened(plateWithSizedHole('gap'));
    await first.apply('Set gap', 'user', setGap('20 mm'));
    const saved = first.document;
    // The reload: a fresh regenerator (no previous solve) solves the saved document.
    const fresh = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const run = (await fresh.regenerate(saved, { generation: 1 })).current as RegenResult;
    const sk = run.sketches.get('s1')!;
    for (const id of ['ep1', 'ep2', 'ep3', 'ep4']) {
      const before = at(saved, id);
      expect(Math.abs(sk.points[id]!.x - before.x), `${id} x`).toBeLessThan(TOL);
      expect(Math.abs(sk.points[id]!.y - before.y), `${id} y`).toBeLessThan(TOL);
    }
    expect(Math.abs(sk.points.hc!.x + 10)).toBeLessThan(TOL);
  });
});

describe('P3-03b sketches-only dry run', () => {
  it('solves the sketches without a kernel call', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const run = await regen.regenerate(sampleDocument(), { generation: 1, dryRun: true, sketchesOnly: true });
    expect(run.current.stats.kernelCalls).toBe(0);
    expect(run.current.sketches.size).toBeGreaterThan(0);
  });

  it('leaves no kernel-skipped result in the cache: a full run after it matches a fresh full run', async () => {
    const doc = sampleDocument();
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    await regen.regenerate(doc, { generation: 1, dryRun: true, sketchesOnly: true });
    const after = await regen.regenerate(doc, { generation: 2 });
    const fresh = await new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() }).regenerate(doc, { generation: 1 });
    expect(after.current.status).toBe('ok');
    expect([...after.current.bodies.keys()].sort()).toEqual([...fresh.current.bodies.keys()].sort());
    expect(after.current.bodies.size).toBeGreaterThan(0);
  });
});


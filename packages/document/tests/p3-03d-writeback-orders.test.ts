// P3-03d: a parameter edit that moves a sketch, with its solve held back, followed by undo, redo, a preview, or a save in
// each order. The stored document must hold the solved positions, and a reload must open the shape the edit asked for. The
// solver is the fake (least squares); its answer is held by a gate the test opens, so each order is deterministic.

import { describe, expect, it } from 'vitest';
import { addFeature } from '../src/edit/commands';
import { DocumentStore } from '../src/store/document-store';
import { serializeProject, parseProject } from '../src/persistence/envelope';
import { emptyDocument } from '../src/samples/block-part';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import type { SketchSolver, SolveRequest, SolveResult } from '../src/contracts/solver';
import type { ModelDocument, SketchFeature } from '../src/schema/types';
import type { RegenResult } from '../src/regen';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];
const TOL = 1e-5;

/** A plate 60 wide (x -30..30) with a circle of radius 5 whose centre is `gapExpr` from the left edge; the sketch's size reads the parameter gap. */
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
    { id: 'hc', kind: 'point', x: -18, y: 0 },
    { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
  ];
  const cons: Con[] = [
    { id: 'kh1', enabled: true, constraint: { kind: 'horizontal', line: 'e1' } },
    { id: 'kv2', enabled: true, constraint: { kind: 'vertical', line: 'e2' } },
    { id: 'kh3', enabled: true, constraint: { kind: 'horizontal', line: 'e3' } },
    { id: 'kv4', enabled: true, constraint: { kind: 'vertical', line: 'e4' } },
    { id: 'kgap', enabled: true, constraint: { kind: 'distanceToLine', a: { entity: 'hc', point: 'self' }, line: 'e4', value: { expr: gapExpr } } },
  ];
  const base = { ...emptyDocument('doc-p3-03d', 'writeback orders'), parameters: [{ id: 'gap', name: 'gap', kind: 'length' as const, expr: '12 mm', scope: { kind: 'global' as const } }] };
  return addFeature(base, { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities: ents, constraints: cons });
}

const setGap = (expr: string) => (doc: ModelDocument): ModelDocument => ({ ...doc, parameters: doc.parameters.map((p) => (p.name === 'gap' ? { ...p, expr } : p)) });

/** The hole's distance from the left edge, read from a document's stored sketch positions. */
function storedGap(doc: ModelDocument): number {
  const f = doc.features.find((x) => x.id === 's1');
  if (!f || f.kind !== 'sketch') throw new Error('no sketch');
  const pt = (id: string) => {
    const e = f.entities.find((x) => x.id === id);
    if (!e || e.kind !== 'point') throw new Error(`no point ${id}`);
    return e;
  };
  return pt('hc').x - pt('ep1').x;
}

/** The hole's distance from the left edge, read from a run's solved positions. */
function solvedGap(run: RegenResult): number {
  const sk = run.sketches.get('s1');
  if (!sk) throw new Error(`no sketch output: ${run.status}`);
  return sk.points.hc!.x - sk.points.ep1!.x;
}

/** A solver whose answer waits for the gate to open, so an edit's solve can be held while other steps run. */
class GatedSolver implements SketchSolver {
  private gate: Promise<void> | null = null;
  private open: (() => void) | null = null;
  private readonly inner = new FakeSolver();
  hold(): void {
    this.gate = new Promise<void>((resolve) => (this.open = resolve));
  }
  release(): void {
    this.open?.();
    this.gate = null;
  }
  async solve(request: SolveRequest): Promise<SolveResult> {
    if (this.gate) await this.gate;
    return this.inner.solve(request);
  }
  dispose(): Promise<void> {
    return this.inner.dispose();
  }
}

/** A store opened on a saved document, as the app does: the load solves the sketch first. */
async function opened(doc: ModelDocument, solver: SketchSolver): Promise<DocumentStore> {
  const store = new DocumentStore({ kernel: new FakeKernel(), solver, document: doc });
  await store.load(serializeProject(doc, '2026-01-01T00:00:00.000Z'));
  return store;
}

/** What a reload shows: the saved text opened in a fresh store, its solve's answer and its stored positions. */
async function reloaded(text: string): Promise<{ solved: number; stored: number }> {
  const { document } = parseProject(text);
  const store = new DocumentStore({ kernel: new FakeKernel(), solver: new FakeSolver(), document });
  const run = await store.load(text);
  return { solved: solvedGap(run.current), stored: storedGap(store.document) };
}

describe('P3-03d: a held solve, then undo, redo, preview or save, in each order', () => {
  it('baseline: edit, solve, undo, redo, save: the stored and the reloaded hole are 20 mm from the left', async () => {
    const solver = new GatedSolver();
    const store = await opened(plateWithSizedHole('gap'), solver);
    await store.apply('gap 20', 'user', setGap('20 mm'));
    await store.undo();
    await store.redo();
    const text = store.serialize('2026-01-02T00:00:00.000Z');
    const r = await reloaded(text);
    expect(Math.abs(storedGap(store.document) - 20), 'stored').toBeLessThan(TOL);
    expect(Math.abs(r.solved - 20), 'reload solve').toBeLessThan(TOL);
  });

  it('edit with the solve held; undo and redo before it finishes; release; save', async () => {
    const solver = new GatedSolver();
    const store = await opened(plateWithSizedHole('gap'), solver);
    solver.hold();
    const edit = store.apply('gap 20', 'user', setGap('20 mm'));
    await store.undo();
    const redo = store.redo();
    solver.release();
    await edit;
    await redo;
    const text = store.serialize('2026-01-02T00:00:00.000Z');
    const r = await reloaded(text);
    expect(Math.abs(storedGap(store.document) - 20), 'stored, after redo').toBeLessThan(TOL);
    expect(Math.abs(r.stored - 20), 'reload: stored positions').toBeLessThan(TOL);
    expect(Math.abs(r.solved - 20), 'reload: solve').toBeLessThan(TOL);
  });

  it('edit with the solve held; a preview opened and left open; release; save', async () => {
    const solver = new GatedSolver();
    const store = await opened(plateWithSizedHole('gap'), solver);
    solver.hold();
    const edit = store.apply('gap 20', 'user', setGap('20 mm'));
    // The preview's own dry run waits on the same gate: it is open (computing, then active) when the edit's solve ends.
    const preview = store.preview('AI: 16 mm', 'ai', setGap('16 mm'));
    solver.release();
    await edit;
    await preview;
    const text = store.serialize('2026-01-02T00:00:00.000Z');
    const r = await reloaded(text);
    // While the preview is open the document is not moved; the saved file already holds the solved positions.
    expect(Math.abs(storedGap(parseProject(text).document) - 20), 'saved positions, with the preview still open').toBeLessThan(TOL);
    expect(Math.abs(r.stored - 20), 'reload: stored positions').toBeLessThan(TOL);
  });

  it('edit with the solve held; undo; release; redo; save', async () => {
    const solver = new GatedSolver();
    const store = await opened(plateWithSizedHole('gap'), solver);
    solver.hold();
    const edit = store.apply('gap 20', 'user', setGap('20 mm'));
    const undo = store.undo();
    solver.release();
    await edit;
    await undo;
    await store.redo();
    const r = await reloaded(store.serialize('2026-01-02T00:00:00.000Z'));
    expect(Math.abs(storedGap(store.document) - 20), 'stored, after redo').toBeLessThan(TOL);
    expect(Math.abs(r.stored - 20), 'reload: stored positions').toBeLessThan(TOL);
  });

  it('a second edit during the first solve: the first is skipped, the second is written back, undo and save', async () => {
    const solver = new GatedSolver();
    const store = await opened(plateWithSizedHole('gap'), solver);
    solver.hold();
    const first = store.apply('gap 20', 'user', setGap('20 mm'));
    const second = store.apply('gap 16', 'user', setGap('16 mm'));
    solver.release();
    await first;
    await second;
    await store.undo();
    const r = await reloaded(store.serialize('2026-01-02T00:00:00.000Z'));
    expect(Math.abs(storedGap(store.document) - 20), 'stored at 20 after undo').toBeLessThan(TOL);
    expect(Math.abs(r.stored - 20), 'reload').toBeLessThan(TOL);
  });
});

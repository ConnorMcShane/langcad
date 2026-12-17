// P3-03d with the real planegcs solver, in Node: a parameter edit that moves a sketch, with its solve held back, followed by
// undo, redo, a preview or a save, in each order. After each order the document is saved, reloaded in a fresh store and
// edited again. Expected: the saved positions are the solved ones, the reload solves to the edited size, and the next edit
// starts from the right shape. The solver is the production SketchSolverAdapter; the kernel is the fake.
import { afterAll, describe, expect, it } from 'vitest';
import { addFeature, DocumentStore, emptyDocument, parseProject, serializeProject, type ModelDocument, type RegenResult, type SketchFeature } from '@cad/document';
import { FakeKernel } from '@cad/document/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { SketchSolverAdapter } from './sketch-solver-adapter';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];
const TOL = 1e-3;
const SAVED = '2026-01-02T00:00:00.000Z';

const adapter = new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {}));
afterAll(() => adapter.dispose?.());

/** A solver that waits for the gate to open, so an edit's solve can be held while the other steps run. */
class GatedSolver {
  private gate: Promise<void> | null = null;
  private open: (() => void) | null = null;
  hold(): void {
    this.gate = new Promise<void>((resolve) => (this.open = resolve));
  }
  release(): void {
    this.open?.();
    this.gate = null;
  }
  async solve(req: Parameters<SketchSolverAdapter['solve']>[0], options?: Parameters<SketchSolverAdapter['solve']>[1]) {
    if (this.gate) await this.gate;
    return adapter.solve(req, options);
  }
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}

/** A plate 60 wide with a circle of radius 5 whose centre is the parameter gap from the left edge; the hole starts at 12. */
function plateWithSizedHole(): ModelDocument {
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
    { id: 'kgap', enabled: true, constraint: { kind: 'distanceToLine', a: { entity: 'hc', point: 'self' }, line: 'e4', value: { expr: 'gap' } } },
  ];
  const base = { ...emptyDocument('doc-p3-03d-real', 'writeback real'), parameters: [{ id: 'gap', name: 'gap', kind: 'length' as const, expr: '12 mm', scope: { kind: 'global' as const } }] };
  return addFeature(base, { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities: ents, constraints: cons });
}

const setGap = (expr: string) => (doc: ModelDocument): ModelDocument => ({ ...doc, parameters: doc.parameters.map((p) => (p.name === 'gap' ? { ...p, expr } : p)) });

/** The hole's distance from the left edge in a document's stored sketch positions. */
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

/** The hole's distance from the left edge in a run's solved sketch. */
function solvedGap(run: RegenResult): number {
  const sk = run.sketches.get('s1');
  if (!sk) throw new Error(`no sketch output: ${run.status}`);
  return sk.points.hc!.x - sk.points.ep1!.x;
}

async function opened(solver: GatedSolver): Promise<DocumentStore> {
  const doc = plateWithSizedHole();
  const store = new DocumentStore({ kernel: new FakeKernel(), solver, document: doc });
  await store.load(serializeProject(doc, SAVED));
  return store;
}

/**
 * Runs one order, then saves, reloads in a fresh store with the real solver, and edits the reloaded document to 16 mm.
 * Returns what a user would see: the saved positions, the reload's solved gap, and the gap after the next edit.
 */
async function order(steps: (store: DocumentStore, solver: GatedSolver) => Promise<void>): Promise<{ stored: number; reloadSolved: number; reloadStored: number; nextEdit: number }> {
  const solver = new GatedSolver();
  const store = await opened(solver);
  await steps(store, solver);
  const text = store.serialize(SAVED);
  const parsed = parseProject(text).document;
  const fresh = new DocumentStore({ kernel: new FakeKernel(), solver: new GatedSolver(), document: parsed });
  const loadRun = await fresh.load(text);
  const reloadSolved = solvedGap(loadRun.current);
  const reloadStored = storedGap(fresh.document);
  await fresh.apply('gap 16', 'user', setGap('16 mm'));
  // The saved file's positions: what the user saves (a preview still open does not move the document).
  return { stored: storedGap(parsed), reloadSolved, reloadStored, nextEdit: storedGap(fresh.document) };
}

function expectShape(r: { stored: number; reloadSolved: number; reloadStored: number; nextEdit: number }, gap: number): void {
  expect(Math.abs(r.stored - gap), `saved positions: gap ${r.stored.toFixed(3)}`).toBeLessThan(TOL);
  expect(Math.abs(r.reloadSolved - gap), `reload solve: gap ${r.reloadSolved.toFixed(3)}`).toBeLessThan(TOL);
  expect(Math.abs(r.nextEdit - 16), `edit to 16 after reload: gap ${r.nextEdit.toFixed(3)}`).toBeLessThan(TOL);
}

describe('P3-03d (real solver): the saved shape after a held solve, undo, redo, preview or save', () => {
  it('baseline: edit, undo, redo, save, reload: 20 mm', async () => {
    const r = await order(async (s) => {
      await s.apply('gap 20', 'user', setGap('20 mm'));
      await s.undo();
      await s.redo();
    });
    expectShape(r, 20);
  });

  it('edit held; undo and redo before it finishes; release; save', async () => {
    const r = await order(async (s, v) => {
      v.hold();
      const edit = s.apply('gap 20', 'user', setGap('20 mm'));
      await s.undo();
      const redo = s.redo();
      v.release();
      await edit;
      await redo;
    });
    expectShape(r, 20);
  });

  it('edit held; a preview open when the solve ends; save', async () => {
    const r = await order(async (s, v) => {
      v.hold();
      const edit = s.apply('gap 20', 'user', setGap('20 mm'));
      const preview = s.preview('AI: 16 mm', 'ai', setGap('16 mm'));
      v.release();
      await edit;
      await preview;
    });
    expectShape(r, 20);
  });

  it('edit held; undo before it finishes; release; redo; save', async () => {
    const r = await order(async (s, v) => {
      v.hold();
      const edit = s.apply('gap 20', 'user', setGap('20 mm'));
      const undo = s.undo();
      v.release();
      await edit;
      await undo;
      await s.redo();
    });
    expectShape(r, 20);
  });

  it('two edits, the first held: the second is written back, undo, save', async () => {
    const r = await order(async (s, v) => {
      v.hold();
      const first = s.apply('gap 20', 'user', setGap('20 mm'));
      const second = s.apply('gap 16', 'user', setGap('16 mm'));
      v.release();
      await first;
      await second;
      await s.undo();
    });
    expectShape(r, 20);
  });
});

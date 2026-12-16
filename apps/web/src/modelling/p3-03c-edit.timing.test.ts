// P3-03c item 3: time from a named-size edit to its commit, with the real planegcs solver in Node and the document store
// (DocumentStore.apply). Two cases, 20 timed edits each after one warm-up, each edit a new value (the regenerator caches by
// content):
//   S  the sample part, width changed each run (50.0 .. 51.9 mm);
//   H  a 100-entity sketch (plate, one circle sized by the parameter gap, 45 more circles), gap changed each run (12.0 .. 13.9 mm).
// Prints the medians (prefix P3-03c-EDIT): commit_ms is the time until the store holds the new value (the call returns
// after its synchronous part), settle_ms is the time until apply resolves (solve and regeneration done). The kernel is the
// fake, the same on both sides; solver_calls counts the real solver calls per edit.
import { afterAll, it } from 'vitest';
import { addFeature, blockWithHolePart, DocumentStore, emptyDocument, setSampleParameter, type ModelDocument, type Parameter, type SketchFeature } from '@cad/document';
import { FakeKernel } from '@cad/document/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { SketchSolverAdapter } from './sketch-solver-adapter';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];

const adapter = new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {}));
afterAll(() => adapter.dispose?.());

class CountingSolver {
  calls = 0;
  solve(req: Parameters<SketchSolverAdapter['solve']>[0], options?: Parameters<SketchSolverAdapter['solve']>[1]) {
    this.calls++;
    return adapter.solve(req, options);
  }
  dispose() {
    return Promise.resolve();
  }
}

/** The 100-entity sketch: a plate of 4 points and 4 lines, a circle whose distance to the left side is gap, and 45 circles on a grid. */
function hundredEntities(): ModelDocument {
  const ents: Ent[] = [
    { id: 'pa', kind: 'point', x: -30, y: -24 },
    { id: 'pb', kind: 'point', x: 30, y: -24 },
    { id: 'pc', kind: 'point', x: 30, y: 24 },
    { id: 'pd', kind: 'point', x: -30, y: 24 },
    { id: 'bottom', kind: 'line', start: 'pa', end: 'pb' },
    { id: 'right', kind: 'line', start: 'pb', end: 'pc' },
    { id: 'top', kind: 'line', start: 'pc', end: 'pd' },
    { id: 'left', kind: 'line', start: 'pd', end: 'pa' },
    { id: 'hc', kind: 'point', x: -18, y: 0 },
    { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
  ];
  for (let i = 0; i < 45; i++) {
    const x = -24 + (i % 9) * 6;
    const y = -18 + Math.floor(i / 9) * 9;
    ents.push({ id: `g${i}`, kind: 'point', x, y }, { id: `gc${i}`, kind: 'circle', center: `g${i}`, radius: 1 });
  }
  const cons: Con[] = [
    { id: 'kh1', enabled: true, constraint: { kind: 'horizontal', line: 'bottom' } },
    { id: 'kv2', enabled: true, constraint: { kind: 'vertical', line: 'right' } },
    { id: 'kh3', enabled: true, constraint: { kind: 'horizontal', line: 'top' } },
    { id: 'kv4', enabled: true, constraint: { kind: 'vertical', line: 'left' } },
    { id: 'kgap', enabled: true, constraint: { kind: 'distanceToLine', a: { entity: 'hc', point: 'self' }, line: 'left', value: { expr: 'gap' } } },
  ];
  const parameters: Parameter[] = [{ id: 'gap', name: 'gap', kind: 'length', expr: '12 mm', scope: { kind: 'global' } }];
  const base = { ...emptyDocument('doc-p3-03c-100', 'P3-03c 100 entities'), parameters };
  return addFeature(base, { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities: ents, constraints: cons });
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

async function measure(label: string, doc: ModelDocument, edit: (v: number) => (d: ModelDocument) => ModelDocument, read: (d: ModelDocument) => number, base: number): Promise<void> {
  const solver = new CountingSolver();
  const store = new DocumentStore({ kernel: new FakeKernel(), solver: solver as unknown as SketchSolverAdapter, document: doc });
  await store.apply('warm-up', 'user', edit(base + 9.05));
  const sync: number[] = [];
  const settle: number[] = [];
  const calls: number[] = [];
  for (let i = 0; i < 20; i++) {
    const v = base + i * 0.1;
    const before = solver.calls;
    const t0 = performance.now();
    const pending = store.apply(`edit ${i}`, 'user', edit(v));
    const t1 = performance.now();
    if (Math.abs(read(store.document) - v) > 1e-9) throw new Error(`${label}: the store does not hold ${v} at once`);
    await pending;
    const t2 = performance.now();
    sync.push(t1 - t0);
    settle.push(t2 - t0);
    calls.push(solver.calls - before);
  }
  process.stdout.write(`P3-03c-EDIT ${label} commit_ms=${median(sync).toFixed(2)} settle_ms=${median(settle).toFixed(2)} solver_calls=${median(calls)} runs=${settle.length}\n`);
}

it('P3-03c edit timing, sample part and a 100-entity sketch (real solver)', async () => {
  await measure(
    'S sample-part',
    blockWithHolePart(emptyDocument('doc-p3-03c-sample', 'sample')),
    (v) => (d) => setSampleParameter(d, 'width', `${v.toFixed(1)} mm`),
    (d) => Number(JSON.stringify(d.parameters.find((p) => p.name === 'width')?.expr ?? '').match(/[\d.]+/)?.[0] ?? NaN),
    50,
  );
  await measure(
    'H hundred-entities',
    hundredEntities(),
    (v) => (d) => ({ ...d, parameters: d.parameters.map((p) => (p.name === 'gap' ? { ...p, expr: `${v.toFixed(1)} mm` } : p)) }),
    (d) => Number(d.parameters.find((p) => p.name === 'gap')?.expr.match(/[\d.]+/)?.[0] ?? NaN),
    12,
  );
});

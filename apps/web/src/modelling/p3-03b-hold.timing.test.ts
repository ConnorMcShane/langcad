// P3-03b item 2: real planegcs solver timing of a size change, in Node. Three cases, each the median of 20 timed
// regenerations, each regeneration a real change: every run uses a value no earlier run used, because the regenerator
// caches a result by content and a value seen before would be answered from the cache, not solved:
//   A  the 60 x 48 plate with a circle 15 mm from its left edge, the size changed to a new value each run (12.1 .. 14.0 mm);
//   B  a 100-entity sketch (10 rectangles and 10 circles), one circle's size changed each run;
//   C  the same 100-entity sketch with all 10 circle sizes driven by one parameter, changed together each run.
// Prints the numbers (prefix P3-03b-TIMING) and asserts only that every regeneration solved. Speed is judged from the
// printed numbers, before (main's code) and after (this branch), not from this test.
import { afterAll, describe, expect, it } from 'vitest';
import { addFeature, emptyDocument, Regenerator, type ModelDocument, type Parameter, type RegenResult, type SketchFeature } from '@cad/document';
import { FakeKernel } from '@cad/document/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import { SketchSolverAdapter } from './sketch-solver-adapter';

type Ent = SketchFeature['entities'][number];
type Con = SketchFeature['constraints'][number];

const adapter = new SketchSolverAdapter(createSolverClient(createInProcessSolverEndpoint, {}));
afterAll(() => adapter.dispose?.());

function rect(p: string, x0: number, y0: number, x1: number, y1: number): { ents: Ent[]; cons: Con[] } {
  const pts = [
    [`${p}a`, x0, y0],
    [`${p}b`, x1, y0],
    [`${p}c`, x1, y1],
    [`${p}d`, x0, y1],
  ] as const;
  const ents: Ent[] = pts.map(([id, x, y]) => ({ id, kind: 'point', x, y }));
  const L = (id: string, s: string, e: string): Ent => ({ id, kind: 'line', start: s, end: e });
  ents.push(L(`${p}bottom`, `${p}a`, `${p}b`), L(`${p}right`, `${p}b`, `${p}c`), L(`${p}top`, `${p}c`, `${p}d`), L(`${p}left`, `${p}d`, `${p}a`));
  const cons: Con[] = [
    { id: `${p}kh1`, enabled: true, constraint: { kind: 'horizontal', line: `${p}bottom` } },
    { id: `${p}kv2`, enabled: true, constraint: { kind: 'vertical', line: `${p}right` } },
    { id: `${p}kh3`, enabled: true, constraint: { kind: 'horizontal', line: `${p}top` } },
    { id: `${p}kv4`, enabled: true, constraint: { kind: 'vertical', line: `${p}left` } },
  ];
  return { ents, cons };
}

function circle(c: string, x: number, y: number, r = 5): Ent[] {
  return [
    { id: c, kind: 'point', x, y },
    { id: `${c}circ`, kind: 'circle', center: c, radius: r },
  ];
}

const sizeToLine = (id: string, point: string, line: string, expr: string): Con => ({
  id,
  enabled: true,
  constraint: { kind: 'distanceToLine', a: { entity: point, point: 'self' }, line, value: { expr } },
});

function doc(entities: Ent[], constraints: Con[], parameters: Parameter[] = []): ModelDocument {
  return addFeature({ ...emptyDocument('doc-p3-03b-timing', 'P3-03b timing'), parameters }, {
    id: 's1',
    name: 'Sketch 1',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities,
    constraints,
  });
}

/** 10 rectangles of 8 entities and 10 circles of 2 entities: exactly 100 entities. The first rectangle holds the circles. */
function hundred(): { ents: Ent[]; cons: Con[]; sized: string[] } {
  const ents: Ent[] = [];
  const cons: Con[] = [];
  for (let r = 0; r < 10; r++) {
    const ox = (r % 5) * 100;
    const oy = Math.floor(r / 5) * 100;
    const k = rect(`r${r}`, ox, oy, ox + 60, oy + 48);
    ents.push(...k.ents);
    cons.push(...k.cons);
  }
  const sized: string[] = [];
  for (let i = 0; i < 10; i++) {
    ents.push(...circle(`h${i}`, 15, 6 + i * 4, 1.5));
    sized.push(`k_s${i}`);
  }
  return { ents, cons, sized: sized as string[] };
}

let generation = 0;
async function regen(r: Regenerator, d: ModelDocument): Promise<{ ms: number; run: RegenResult }> {
  const t0 = performance.now();
  const run = (await r.regenerate(d, { generation: ++generation })).current as RegenResult;
  return { ms: performance.now() - t0, run };
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

const RUNS = 20;
/** A size value no other run uses: 12.1 mm for run 1 up to 14.0 mm for run 20. Run 0 (the solved base) is 12 mm. */
const valueOf = (i: number): string => `${(12 + i * 0.1).toFixed(1)} mm`;

async function measure(label: string, base: { entities: Ent[]; constraints: Con[] }, toggle: (i: number) => { constraints: Con[]; parameters?: Parameter[] }) {
  const r = new Regenerator({ kernel: new FakeKernel(), solver: adapter });
  // The sketch is solved once before the timed runs, so each timed run is a change to a solved sketch.
  await regen(r, doc(base.entities, base.constraints, toggle(0).parameters ?? []));
  const times: number[] = [];
  const calls: number[] = [];
  let solved = true;
  for (let i = 1; i <= RUNS; i++) {
    const t = toggle(i);
    const out = await regen(r, doc(base.entities, t.constraints, t.parameters ?? []));
    times.push(out.ms);
    calls.push(out.run.stats.solverCalls);
    solved = solved && out.run.sketches.get('s1')?.status === 'solved';
  }
  const line = `P3-03b-TIMING ${label} median_ms=${median(times).toFixed(2)} min_ms=${Math.min(...times).toFixed(2)} max_ms=${Math.max(...times).toFixed(2)} solver_calls_per_change=${median(calls)} runs=${RUNS} all_solved=${solved}`;
  process.stdout.write(line + "\n");
  return { solved };
}

describe('P3-03b item 2: real-solver timing of a size change', () => {
  it('A: the 60 x 48 plate and a circle, the size changed 12 <-> 20', async () => {
    const p = rect('p', -30, -24, 30, 24);
    const ents = [...p.ents, ...circle('hc', -15, 0)];
    const out = await measure('A_plate_one_size', { entities: ents, constraints: p.cons }, (i) => ({
      constraints: [...p.cons, sizeToLine('k_left', 'hc', 'pleft', valueOf(i))],
    }));
    expect(out.solved).toBe(true);
  });

  it('B: a 100-entity sketch, one circle size changed 12 <-> 20', async () => {
    const h = hundred();
    expect(h.ents.length).toBe(100);
    const out = await measure('B_100_one_size', { entities: h.ents, constraints: h.cons }, (i) => ({
      constraints: [...h.cons, sizeToLine('k_s0', 'h0', 'r0left', valueOf(i))],
    }));
    expect(out.solved).toBe(true);
  });

  it('C: the same 100-entity sketch, ten circle sizes driven by one parameter, changed together 12 <-> 20', async () => {
    const h = hundred();
    const sizes = (): Con[] => h.sized.map((id, i) => sizeToLine(id, `h${i}`, 'r0left', 'gap'));
    const param = (i: number): Parameter[] => [{ id: 'gap', name: 'gap', kind: 'length', expr: valueOf(i), scope: { kind: 'global' } } as Parameter];
    const out = await measure('C_100_ten_sizes_one_parameter', { entities: h.ents, constraints: h.cons }, (i) => ({
      constraints: [...h.cons, ...sizes()],
      parameters: param(i),
    }));
    expect(out.solved).toBe(true);
  });
});

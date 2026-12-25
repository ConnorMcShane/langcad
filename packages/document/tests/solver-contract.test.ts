// The sketch solver's contract as the regenerator uses it: cancellation when a newer run supersedes, typed failures,
// suspects that are never presented as proof, the constraints that changed, and the sample width driving the sketch.

import { describe, expect, it } from 'vitest';
import type { SketchSolver, SolveOptions, SolveRequest, SolveResult } from '../src/contracts/solver';
import { Regenerator } from '../src/regen';
import { changedConstraintIds } from '../src/regen/solver-request';
import { notSolvedMessage } from '../src/regen/sketch-step';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { setParamExpr } from '../src/testing/fixtures';
import { emptyDocument, type ModelDocument } from '@cad/language';
import { blockWithHolePart, setSampleParameter } from '../src/samples/block-part';

/** Records the options of every call, and answers with a scripted behaviour. */
class ScriptedSolver implements SketchSolver {
  readonly calls: { req: SolveRequest; options: SolveOptions | undefined }[] = [];
  constructor(private readonly behave: (req: SolveRequest, options: SolveOptions | undefined) => Promise<SolveResult>) {}
  async solve(req: SolveRequest, options?: SolveOptions): Promise<SolveResult> {
    this.calls.push({ req, options });
    return this.behave(req, options);
  }
  async dispose(): Promise<void> {
    /* nothing to release */
  }
}

/** A converged answer that keeps every stored point where it is, so the sketch has geometry to commit. */
function solved(req?: SolveRequest): SolveResult {
  const points: Record<string, { x: number; y: number }> = {};
  for (const e of req?.entities ?? []) if (e.kind === 'point') points[e.id] = { x: e.x, y: e.y };
  return { status: 'solved', dof: 0, points, radii: {}, redundant: [], conflicting: [], diagnostics: [], mobility: {} };
}

function failedWith(message: string, suspects: { id: string; reason: string }[] = []): SolveResult {
  return {
    status: 'failed',
    dof: -1,
    points: {},
    radii: {},
    redundant: [],
    conflicting: [],
    diagnostics: [{ code: 'NOT_CONVERGED', message, constraints: suspects.map((s) => s.id) }],
    mobility: {},
    suspects,
  };
}

/** The block sample reduced to its one sketch, so the solver is called once per regeneration. */
function oneSketch(): ModelDocument {
  const d = blockWithHolePart(emptyDocument());
  return { ...d, features: d.features.filter((f) => f.id === 's1') };
}

describe('sketch solver contract: cancellation', () => {
  it('a solve in flight is cancelled when a newer run supersedes it, and the run ends as superseded', async () => {
    let seenAbort = false;
    const solver = new ScriptedSolver(
      (_req, options) =>
        new Promise<SolveResult>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            seenAbort = true;
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        }),
    );
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    let current = true;
    const started = performance.now();
    const pending = regen.regenerate(oneSketch(), { generation: 1, isCurrent: () => current });
    setTimeout(() => {
      current = false;
    }, 30);
    const run = await pending;
    expect(run.current.status).toBe('superseded');
    expect(seenAbort).toBe(true);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('a solver that reports an AbortError while the run is still current is treated as superseded, not as a failure', async () => {
    const solver = new ScriptedSolver(async () => {
      throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    });
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    const run = await regen.regenerate(oneSketch(), { generation: 1 });
    expect(run.current.status).toBe('superseded');
  });
});

describe('sketch solver contract: typed failures become plain feature errors', () => {
  it('a solve that ran past its limit is a SKETCH_TOO_SLOW feature error, not a conflict', async () => {
    const solver = new ScriptedSolver(async () => {
      throw Object.assign(new Error('The solve ran for more than 1 s, so the solver was stopped and restarted. The sketch is unchanged.'), {
        name: 'SketchSolverFailure',
        reason: 'TIMED_OUT',
        limitMs: 1000,
      });
    });
    const run = await new Regenerator({ kernel: new FakeKernel(), solver }).regenerate(oneSketch(), { generation: 1 });
    expect(run.current.features.get('s1')).toEqual({
      state: 'error',
      code: 'SKETCH_TOO_SLOW',
      message: 'The sketch took too long to solve, so the solver was stopped and restarted.',
      detail: 'The solve ran for more than 1 s, so the solver was stopped and restarted. The sketch is unchanged.',
    });
  });

  it('a solver that stopped unexpectedly is a SKETCH_SOLVER_FAILED feature error', async () => {
    const solver = new ScriptedSolver(async () => {
      throw Object.assign(new Error('The solver stopped unexpectedly (boom).'), { name: 'SketchSolverFailure', reason: 'WORKER_FAILED' });
    });
    const run = await new Regenerator({ kernel: new FakeKernel(), solver }).regenerate(oneSketch(), { generation: 1 });
    expect(run.current.features.get('s1')).toMatchObject({ state: 'error', code: 'SKETCH_SOLVER_FAILED' });
  });
});

describe('sketch solver contract: suspects are likely, never proved', () => {
  it('a failed solve names its suspects as likely causes, and gives no constraint ids as a conflict', async () => {
    const solver = new ScriptedSolver(async () =>
      failedWith('The solver did not converge from the drawn geometry.', [{ id: 'k_width', reason: 'edited in this request' }]),
    );
    const run = await new Regenerator({ kernel: new FakeKernel(), solver }).regenerate(oneSketch(), { generation: 1 });
    const state = run.current.features.get('s1');
    expect(state).toMatchObject({ state: 'error', code: 'SKETCH_NOT_SOLVED' });
    if (state?.state !== 'error') throw new Error('expected an error state');
    expect(state.message).toContain('Likely causes, not proved: the 40 mm horizontal distance (edited in this request).');
    expect(state.constraintIds).toBeUndefined();
  });

  it('notSolvedMessage: input errors are named as the sketch cannot be solved, and suspects are never called proof', () => {
    const invalid: SolveResult = {
      ...failedWith('x'),
      diagnostics: [{ code: 'INVALID_INPUT', message: 'Constraint k1 refers to entity e9, which is not in the sketch.', constraints: ['k1'] }],
    };
    expect(notSolvedMessage({ ...invalid, diagnostics: [{ ...invalid.diagnostics[0]!, cause: 'reference' }] }, () => 'the 5 mm radius')).toBe(
      'The sketch cannot be solved: the 5 mm radius refers to an entity that is not in the sketch.',
    );
    const guess = failedWith('The solver did not converge.', [{ id: 'c3', reason: 'largest remaining error 1.0e-2' }]);
    const text = notSolvedMessage(guess);
    expect(text).toContain('not proved');
    expect(text).not.toMatch(/conflict/i);
  });
});

describe('sketch solver contract: the constraints that changed', () => {
  it('the second regeneration names the constraint that changed; the first names the sizes, since nothing was solved before (P3-03c)', async () => {
    const solver = new ScriptedSolver(async (req) => solved(req));
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    const first = blockWithHolePart(emptyDocument());
    // The block's sketch is the call that carries its width constraint (the hole sketch has none).
    const blockCalls = () => solver.calls.filter((c) => c.req.constraints.some((k) => k.id === 'k_width'));
    await regen.regenerate(first, { generation: 1 });
    expect(blockCalls()).toHaveLength(1);
    // A sketch with no previous solve has no stored request to compare with, so each of its sizes counts as changed: the plate
    // holds where it is, and the sized part moves to its size (the write-back of a new sketch and the first solve after a load).
    expect(blockCalls()[0]!.options?.changed).toEqual(['k_width', 'k_height']);
    await regen.regenerate(setSampleParameter(first, 'width', '50 mm'), { generation: 2 });
    expect(blockCalls().at(-1)!.options?.changed).toEqual(['k_width']);
    await regen.regenerate(setSampleParameter(first, 'width', '40 mm'), { generation: 3 });
    expect(blockCalls().at(-1)!.options?.changed).toEqual(['k_width']);
  });

  it('changedConstraintIds: edited and new constraints, not unchanged ones', () => {
    const base: SolveRequest = {
      entities: [],
      constraints: [
        { id: 'a', constraint: { kind: 'radius', entity: 'c', value: 5 } },
        { id: 'b', constraint: { kind: 'horizontal', line: 'l' } },
      ],
    };
    const edited: SolveRequest = {
      entities: [],
      constraints: [
        { id: 'a', constraint: { kind: 'radius', entity: 'c', value: 6 } },
        { id: 'b', constraint: { kind: 'horizontal', line: 'l' } },
        { id: 'n', constraint: { kind: 'vertical', line: 'm' } },
      ],
    };
    expect(changedConstraintIds(base, edited)).toEqual(['a', 'n']);
    expect(changedConstraintIds(base, base)).toEqual([]);
  });
});

/** Times out on its first call only, and solves every later call with the fake solver. */
function timesOutOnce(): ScriptedSolver {
  const real = new FakeSolver();
  let first = true;
  return new ScriptedSolver(async (req) => {
    if (first) {
      first = false;
      throw Object.assign(new Error('The solve ran for more than 1 s, so the solver was stopped and restarted. The sketch is unchanged.'), {
        name: 'SketchSolverFailure',
        reason: 'TIMED_OUT',
        limitMs: 1000,
      });
    }
    return real.solve(req);
  });
}

describe('sketch solver contract: transient failures are never remembered', () => {
  it('a width that timed out is solved again when it is set again, and the features downstream recover', async () => {
    const solver = timesOutOnce();
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    const doc = blockWithHolePart(emptyDocument());
    const at33 = setSampleParameter(doc, 'width', '33 mm');
    const slow = await regen.regenerate(at33, { generation: 1 });
    expect(slow.current.features.get('s1')).toMatchObject({ state: 'error', code: 'SKETCH_TOO_SLOW' });
    const back = await regen.regenerate(doc, { generation: 2 });
    expect(back.current.status).toBe('ok');
    const again = await regen.regenerate(at33, { generation: 3 });
    expect(again.current.features.get('s1')).toMatchObject({ state: 'ok' });
    expect(again.current.sketches.get('s1')!.points.ep2!.x).toBeCloseTo(33, 6);
    expect(again.current.status).toBe('ok');
    expect([...again.current.features.values()].every((st) => st.state === 'ok' || st.state === 'suppressed')).toBe(true);
  });

  it('a solver that stops at its own time limit is SKETCH_TIME_LIMIT, not SKETCH_NOT_SOLVED, and is solved again later', async () => {
    const real = new FakeSolver();
    let first = true;
    const solver = new ScriptedSolver(async (req) => {
      if (first) {
        first = false;
        return {
          ...failedWith('The solve stopped at its time limit (1000 ms) before it could decide. This does not prove a conflict.'),
          diagnostics: [{ code: 'TIME_LIMIT', message: 'The solve stopped at its time limit (1000 ms) before it could decide. This does not prove a conflict.', constraints: [] }],
        };
      }
      return real.solve(req);
    });
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    const doc = blockWithHolePart(emptyDocument());
    const stopped = await regen.regenerate(doc, { generation: 1 });
    expect(stopped.current.features.get('s1')).toMatchObject({ state: 'error', code: 'SKETCH_TIME_LIMIT' });
    const callsBefore = solver.calls.length;
    const again = await regen.regenerate(doc, { generation: 2 });
    expect(solver.calls.length).toBeGreaterThan(callsBefore);
    expect(again.current.features.get('s1')).toMatchObject({ state: 'ok' });
  });

  it('the same document regenerated after a timeout tries the solve again, rather than reusing the failure', async () => {
    const solver = timesOutOnce();
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    const at33 = setSampleParameter(blockWithHolePart(emptyDocument()), 'width', '33 mm');
    const first = await regen.regenerate(at33, { generation: 1 });
    expect(first.current.features.get('s1')).toMatchObject({ code: 'SKETCH_TOO_SLOW' });
    const callsBefore = solver.calls.length;
    const second = await regen.regenerate(at33, { generation: 2 });
    expect(solver.calls.length).toBeGreaterThan(callsBefore);
    expect(second.current.features.get('s1')).toMatchObject({ state: 'ok' });
  });
});

describe('sample block width drives the sketch', () => {
  it('a width of 50 mm moves the solved corner of the block sketch to 50 mm, through the solver', async () => {
    const regen = new Regenerator({ kernel: new FakeKernel(), solver: new FakeSolver() });
    const doc = blockWithHolePart(emptyDocument());
    const base = await regen.regenerate(doc, { generation: 1 });
    expect(base.current.status).toBe('ok');
    expect(base.current.sketches.get('s1')!.points.ep2!.x).toBeCloseTo(40, 6);
    const wider = await regen.regenerate(setSampleParameter(doc, 'width', '50 mm'), { generation: 2 });
    expect(wider.current.status).toBe('ok');
    expect(wider.current.sketches.get('s1')!.points.ep2!.x).toBeCloseTo(50, 6);
    expect(wider.current.sketches.get('s1')!.status).toBe('solved');
    expect(wider.current.sketches.get('s1')!.dof).toBe(0);
  });

  it('a width that is not a length blocks the sketch before it reaches the solver', async () => {
    const solver = new ScriptedSolver(async () => solved());
    const regen = new Regenerator({ kernel: new FakeKernel(), solver });
    const run = await regen.regenerate(setParamExpr(blockWithHolePart(emptyDocument()), 'width', '5 kg'), { generation: 1 });
    // The parameter is an error, so the sketch that uses it is blocked and never reaches the solver.
    expect(run.current.features.get('s1')).toMatchObject({ state: 'blocked' });
    expect(solver.calls.filter((c) => c.req.constraints.some((k) => k.id === 'k_width'))).toHaveLength(0);
  });
});

// What the user reads about a sketch that cannot be solved: one idea per sentence, constraints named by what they are
// (with their values as the sketch evaluates them), never by internal ids. Technical detail (residuals, time limits,
// the solver's own wording) goes in the separate `detail` field.

import { describe, expect, it } from 'vitest';
import type { SketchSolver, SolveDiagnostic, SolveRequest, SolveResult } from '../src/contracts/solver';
import { Regenerator } from '../src/regen';
import { notSolvedMessage } from '../src/regen/features';
import { FakeKernel } from '../src/testing/fake-kernel';
import { blockWithHolePart, emptyDocument } from '../src/samples/block-part';
import type { ModelDocument } from '../src/schema/types';

class ScriptedSolver implements SketchSolver {
  constructor(private readonly answer: (req: SolveRequest) => SolveResult) {}
  async solve(req: SolveRequest): Promise<SolveResult> {
    return this.answer(req);
  }
  async dispose(): Promise<void> {
    /* nothing to release */
  }
}

function result(status: SolveResult['status'], diagnostics: SolveDiagnostic[], extra: Partial<SolveResult> = {}): SolveResult {
  return { status, dof: -1, points: {}, radii: {}, redundant: [], conflicting: [], diagnostics, mobility: {}, ...extra };
}

/** The block's one sketch: width 40 mm (k_width, horizontal), height 20 mm (k_height, vertical). */
function oneSketch(): ModelDocument {
  const d = blockWithHolePart(emptyDocument());
  return { ...d, features: d.features.filter((f) => f.id === 's1') };
}

async function stateOf(solver: SketchSolver, doc = oneSketch()) {
  const run = await new Regenerator({ kernel: new FakeKernel(), solver }).regenerate(doc, { generation: 1 });
  return run.current.features.get('s1') as { state: string; code?: string; message?: string; detail?: string };
}

describe('sketch messages: a conflict is named by what the constraints are', () => {
  it('two contradicting dimensions are named by their values, in one sentence, with no internal ids', async () => {
    const state = await stateOf(
      new ScriptedSolver(() =>
        result('conflicting', [{ code: 'CONFLICT', message: 'Constraints k_width, k_height conflict. This is proved by the solver.', constraints: ['k_width', 'k_height'] }], {
          conflicting: ['k_width', 'k_height'],
        }),
      ),
    );
    expect(state).toMatchObject({ state: 'error', code: 'SKETCH_CONFLICT' });
    expect(state.message).toBe('The sketch cannot be solved: the 40 mm horizontal distance and the 20 mm vertical distance contradict each other.');
    expect(state.message).not.toMatch(/k_|ep\d|constraint k/);
  });

  it('the solver\'s own wording goes in the detail field, not in the sentence', async () => {
    const state = await stateOf(
      new ScriptedSolver(() =>
        result('conflicting', [{ code: 'CONFLICT', message: 'Constraints k_width, k_height conflict. This is proved by the solver.', constraints: ['k_width', 'k_height'] }], {
          conflicting: ['k_width', 'k_height'],
        }),
      ),
    );
    expect(state.detail).toContain('This is proved by the solver.');
    expect(state.message).not.toContain('proved by the solver');
  });
});

describe('sketch messages: suspects are one list, each with a useful reason', () => {
  it('the sentence about a failed solve says it proves nothing, and the list of likely causes appears once', async () => {
    const state = await stateOf(
      new ScriptedSolver(() =>
        result('failed', [{ code: 'NOT_CONVERGED', message: 'The solver did not converge (largest remaining error 1.0e-2). This does not prove a conflict.', constraints: [] }], {
          suspects: [
            { id: 'k_width', reason: 'changed in this edit' },
            { id: 'k_height', reason: 'still off by the most after the solve' },
          ],
        }),
      ),
    );
    expect(state).toMatchObject({ state: 'error', code: 'SKETCH_NOT_SOLVED' });
    expect(state.message).toBe(
      'The sketch did not solve from its drawn positions, so nothing is proved. Likely causes, not proved: the 40 mm horizontal distance (changed in this edit); the 20 mm vertical distance (still off by the most after the solve).',
    );
    expect(state.message!.match(/Likely causes/g)).toHaveLength(1);
    expect(state.detail).toContain('largest remaining error 1.0e-2');
  });

  it('notSolvedMessage gives the same single list for a failed result, and never a second one', () => {
    const r = result('failed', [{ code: 'NOT_CONVERGED', message: 'x', constraints: [] }], { suspects: [{ id: 'c3', reason: 'changed in this edit' }] });
    const text = notSolvedMessage(r, () => 'the 5 mm radius');
    expect(text.match(/Likely causes/g)).toHaveLength(1);
    expect(text).toContain('the 5 mm radius (changed in this edit)');
  });
});

describe('sketch messages: input errors and time limits', () => {
  it('a constraint on a point that needs a line says what it cannot be applied to', async () => {
    const doc = oneSketch();
    const state = await stateOf(
      new ScriptedSolver(() => result('failed', [{ code: 'INVALID_INPUT', message: 'k_width needs a line', constraints: ['k_width'], cause: 'combination', entities: ['ep1'] } as SolveDiagnostic])),
      doc,
    );
    expect(state).toMatchObject({ state: 'error', code: 'SKETCH_NOT_SOLVED' });
    expect(state.message).toBe('The sketch cannot be solved: the 40 mm horizontal distance cannot be applied to the point.');
  });

  it('a reference to something that is not in the sketch is named by the constraint', async () => {
    const state = await stateOf(
      new ScriptedSolver(() => result('failed', [{ code: 'INVALID_INPUT', message: 'k_height refers to e9', constraints: ['k_height'], cause: 'reference', entities: [] } as SolveDiagnostic])),
    );
    expect(state.message).toBe('The sketch cannot be solved: the 20 mm vertical distance refers to an entity that is not in the sketch.');
  });

  it('an arc whose end points are not on its radius is an input error, named as the arc', async () => {
    const state = await stateOf(
      new ScriptedSolver(() => result('failed', [{ code: 'INVALID_INPUT', message: "Arc 'a1' has end points at very different distances", constraints: [], cause: 'arc-endpoints', entities: ['a1'] } as SolveDiagnostic])),
      arcSketch(),
    );
    expect(state).toMatchObject({ state: 'error', code: 'SKETCH_NOT_SOLVED' });
    expect(state.message).toBe('The sketch cannot be solved: the end points of the arc are not on its radius.');
  });

  it('a time limit says the sketch took too long, with the limit only in the detail', async () => {
    const state = await stateOf(
      new ScriptedSolver(() => result('failed', [{ code: 'TIME_LIMIT', message: 'The solve stopped at its time limit (1000 ms).', constraints: [] }])),
    );
    expect(state).toMatchObject({ state: 'error', code: 'SKETCH_TIME_LIMIT' });
    expect(state.message).toBe('The sketch took too long to solve, so the solver stopped before it could decide.');
    expect(state.detail).toContain('1000 ms');
  });
});

/** A sketch with one arc: centre p0 at the origin, start 5 mm away, end 2 mm away. */
function arcSketch(): ModelDocument {
  const d = emptyDocument();
  return {
    ...d,
    features: [
      {
        id: 's1',
        name: 'Arc',
        kind: 'sketch',
        suppressed: false,
        plane: { kind: 'origin', plane: 'XY' },
        entities: [
          { id: 'p0', kind: 'point', x: 0, y: 0 },
          { id: 'ps', kind: 'point', x: 5, y: 0 },
          { id: 'pe', kind: 'point', x: 0, y: 2 },
          { id: 'a1', kind: 'arc', center: 'p0', start: 'ps', end: 'pe' },
        ],
        constraints: [],
      },
    ],
  } as ModelDocument;
}

// The production SketchSolver: the document's contract, implemented over the solver worker's client (packages/solver).
// The mapping of ids and kinds is in sketch-solver-mapping.ts. This file adds the request's options, the time limit and
// the typed failures.
//
// Failures, as the document layer sees them (contracts/solver.ts):
//   - a solve that ran past its time limit: SketchSolverFailure, reason TIMED_OUT. The worker was restarted.
//   - a solver that stopped, or did not start: SketchSolverFailure, reason WORKER_FAILED.
//   - a solve cancelled by a newer regeneration (signal aborted, or a newer request replaced it): AbortError.
//     The regenerator reads this as superseded, not as a failed feature.
// A solve that cannot be answered never hangs: every path above settles the promise.

import type { SketchSolver, SolveOptions, SolveRequest, SolveResult } from '@cad/document';
import { isSolverFailure, type DragBeginResult, type DragFrame, type DragHandle, type DragMoveResult, type SolverClient } from '@cad/solver';
import { solvePinned, withoutPinnedCircles } from './pinned-sketch';
import { fromSolverResult, toSolverSketch } from './sketch-solver-mapping';

/**
 * A drag of one sketch on the solver's drag session (P3-11). A drag moves a point, a line or a circle's radius a step at a
 * time, from the solved sketch it began on, and every frame is a valid solved place (or the last one, when none is).
 */
export interface SketchDragSolver {
  beginDrag(request: SolveRequest, handle: DragHandle, grab: { x: number; y: number }): Promise<DragBeginResult>;
  moveDrag(pointer: { x: number; y: number }): Promise<DragMoveResult>;
  endDrag(): Promise<DragFrame | null>;
}

/** A cancelled solve. The name is the one the document layer and the kernel adapter read as a cancellation. */
export function solveCancelled(message = 'The solve was cancelled because a newer change replaced it.'): Error {
  const e = new Error(message);
  e.name = 'AbortError';
  return e;
}

/** Maps a failure of the solver client to the document contract's error. Anything unrecognised passes through. */
export function contractFailure(err: unknown): unknown {
  if (!isSolverFailure(err)) return err;
  switch (err.reason) {
    case 'CANCELLED':
      return solveCancelled(err.message);
    case 'TIMED_OUT':
      return Object.assign(new Error(err.message), { name: 'SketchSolverFailure' as const, reason: 'TIMED_OUT' as const, limitMs: err.limitMs ?? undefined });
    case 'NOT_STARTED':
    case 'WORKER_FAILED':
    case 'DISPOSED':
      return Object.assign(new Error(err.message), { name: 'SketchSolverFailure' as const, reason: 'WORKER_FAILED' as const });
  }
}

/**
 * The time limit for one sketch solve, in ms. A regeneration should not freeze the app: a typical sketch solves in a few
 * milliseconds (ADR-001: a 100-line chain in 4.4 ms), so 1 s leaves a wide margin. A solve that takes longer is stopped,
 * the worker restarts (a few tens of ms), and the sketch feature reports 'took too long'. One planegcs call cannot be
 * interrupted, so the limit is enforced by restarting the worker, not inside the solve.
 */
export const SKETCH_SOLVE_LIMIT_MS = 1000;

/** What the app shows about the sketch solver: how many solves ran, and how long the last and the slowest took. */
export interface SolverStats {
  readonly solves: number;
  readonly failures: number;
  readonly timeouts: number;
  readonly cancelled: number;
  /** Wall time of the last solve that was answered, in ms (the worker round trip included). Null before the first. */
  readonly lastMs: number | null;
  readonly maxMs: number | null;
}

type Outcome = 'solves' | 'failures' | 'timeouts' | 'cancelled';

/** The counter a failed solve belongs to: a cancellation, a run past its limit, or any other failure. */
function outcomeOf(err: unknown): Outcome {
  if ((err as Error).name === 'AbortError') return 'cancelled';
  if ((err as { reason?: unknown }).reason === 'TIMED_OUT') return 'timeouts';
  return 'failures';
}

export class SketchSolverAdapter implements SketchSolver {
  readonly #client: SolverClient;
  #stats: SolverStats = { solves: 0, failures: 0, timeouts: 0, cancelled: 0, lastMs: null, maxMs: null };

  constructor(client: SolverClient) {
    this.#client = client;
  }

  /** Counts of this adapter's solves, for the app's diagnostics and the browser checks. */
  get stats(): SolverStats {
    return this.#stats;
  }

  async solve(request: SolveRequest, options: SolveOptions = {}): Promise<SolveResult> {
    const stated = solvePinned(request);
    if (stated) {
      this.#count('solves', 0);
      return stated;
    }
    const split = withoutPinnedCircles(request);
    if (!split) return this.#solveAll(request, options);
    const left = new Set(split.rest.constraints.map((c) => c.id));
    const r = await this.#solveAll(split.rest, options.changed ? { ...options, changed: options.changed.filter((id) => left.has(id)) } : options);
    return { ...r, points: { ...r.points, ...split.solved.points }, radii: { ...r.radii, ...split.solved.radii }, mobility: { ...r.mobility, ...split.solved.mobility } };
  }

  async #solveAll(request: SolveRequest, options: SolveOptions): Promise<SolveResult> {
    // A sketch the solver cannot express is refused here, by name, before anything is sent.
    const sketch = toSolverSketch(request);
    const changed = options.changed && options.changed.length > 0 ? [...options.changed] : undefined;
    const callOptions = options.signal ? { signal: options.signal } : {};
    const started = performance.now();
    let answer;
    try {
      answer = await this.#client.solve(sketch, changed ? { changed } : {}, callOptions);
    } catch (err) {
      const mapped = contractFailure(err);
      this.#count(outcomeOf(mapped), null);
      throw mapped;
    }
    const ms = performance.now() - started;
    // A newer solve replaced this one before it started: the solver answers it without running (latest-wins).
    if (answer.diagnostics.some((d) => d.code === 'superseded')) {
      this.#count('cancelled', null);
      throw solveCancelled();
    }
    this.#count('solves', ms);
    return fromSolverResult(answer, request);
  }

  /** Adds one to the counter of an outcome. A solve answered with a time reports that time as the last and slowest. */
  #count(which: Outcome, ms: number | null): void {
    const s = this.#stats;
    this.#stats = {
      solves: s.solves + (which === 'solves' ? 1 : 0),
      failures: s.failures + (which === 'failures' ? 1 : 0),
      timeouts: s.timeouts + (which === 'timeouts' ? 1 : 0),
      cancelled: s.cancelled + (which === 'cancelled' ? 1 : 0),
      lastMs: ms ?? s.lastMs,
      maxMs: ms === null ? s.maxMs : Math.max(s.maxMs ?? 0, ms),
    };
  }

  async dispose(): Promise<void> {
    this.#client.dispose();
  }

  /** Starts a drag on the solver. A sketch that cannot be expressed is refused with its reason, not thrown. */
  async beginDrag(request: SolveRequest, handle: DragHandle, grab: { x: number; y: number }): Promise<DragBeginResult> {
    let sketch;
    try {
      sketch = toSolverSketch(request);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, diagnostics: [{ severity: 'error', code: 'invalid-reference', message, constraintIds: [], entityIds: [] }] };
    }
    try {
      return await this.#client.drag.begin(sketch, handle, grab);
    } catch (err) {
      throw contractFailure(err);
    }
  }

  moveDrag(pointer: { x: number; y: number }): Promise<DragMoveResult> {
    return this.#client.drag.move(pointer);
  }

  async endDrag(): Promise<DragFrame | null> {
    try {
      return await this.#client.drag.end();
    } catch (err) {
      throw contractFailure(err);
    }
  }
}

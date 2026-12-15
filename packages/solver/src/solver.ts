// Headless entry for Node and in-process callers. It goes through the same SolverHost as the worker, so a WASM abort
// (planegcs out of memory on an inconsistent system) recreates the module and retries the solve once, exactly as in the
// browser. Every call returns a promise: module loading and recovery are asynchronous.
// Browser code should use the client in client.ts, which talks to the worker.

import { SolverHost } from './host';
import { loadPlanegcs } from './planegcs';
import type { RequestMessage, OpMap } from './protocol';
import type { DragFrame, DragHandle, Diagnostic, Point2, SketchInput, SolveRequestOptions, SolveResult, PinMode } from './types';

export interface SolverDrag {
  /** Moves the dragged handle to the pointer. Resolves with the frame; 'stalled' only when no valid step existed. */
  move(pointer: Point2): Promise<DragFrame>;
  end(): Promise<DragFrame | null>;
}

export type SolverDragBegin =
  | { readonly ok: true; readonly drag: SolverDrag; readonly pinMode: PinMode; readonly diagnostics: readonly Diagnostic[] }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

export interface Solver {
  solve(sketch: SketchInput, options?: SolveRequestOptions): Promise<SolveResult>;
  beginDrag(sketch: SketchInput, handle: DragHandle, grab: Point2): Promise<SolverDragBegin>;
}

export async function createSolver(options: { wasmUrl?: string } = {}): Promise<Solver> {
  const host = new SolverHost(() => loadPlanegcs(options.wasmUrl));
  let nextId = 1;
  async function call<K extends keyof OpMap>(op: K, payload: OpMap[K]['req']): Promise<OpMap[K]['res']> {
    const reply = await host.handle({ id: nextId++, op, payload } as RequestMessage<K>);
    if (!reply.ok) throw new Error(reply.error);
    return reply.result as OpMap[K]['res'];
  }
  return {
    solve: (sketch, options) => call('solve', { sketch, ...options }),
    async beginDrag(sketch, handle, grab) {
      const b = await call('dragBegin', { sketch, handle, grab });
      if (!b.ok) return { ok: false, diagnostics: b.diagnostics };
      const session = b.session;
      return {
        ok: true,
        pinMode: b.pinMode,
        diagnostics: b.diagnostics,
        drag: {
          move: (pointer) => call('dragMove', { session, pointer }),
          end: () => call('dragEnd', { session }),
        },
      };
    },
  };
}

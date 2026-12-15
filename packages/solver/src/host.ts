// Request dispatcher used by the worker, and by tests that run the same code in-process.
// Holds planegcs and the open drag sessions. Requests are handled one at a time, in arrival order. Every failure is
// turned into a plain message; nothing is thrown out.
//
// WASM aborts: planegcs runs out of its fixed heap on some inconsistent systems and the module aborts. An aborted
// module cannot be used again, so the host drops it and loads a fresh one. A solve that aborted is retried once in
// fallback mode: the planegcs solve is skipped and the result explains the failure without a proof (ADR-009).
// Open drag sessions belong to the dead module, so they are closed.
//
// Superseding: a solve request that a newer solve request has replaced is answered without running. A running solve
// checks for a newer request between solver calls and stops there.

import { beginDrag, type DragSession } from './drag';
import { suggestConstraints } from './suggest';
import { solveSketch, supersededResult } from './solve';
import type { PgModule } from './planegcs';
import type { OpMap, RequestMessage, ResponseMessage } from './protocol';

export type ModuleLoader = () => Promise<PgModule>;

/** True for an error that came from a WASM abort (planegcs out of memory, or a trap inside the module). */
export function isWasmAbort(e: unknown): boolean {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /Aborted|RuntimeError|out of memory|OOM/i.test(text);
}

function failure(id: number, e: unknown): ResponseMessage {
  const text = e instanceof Error ? e.message : String(e);
  return { id, ok: false, error: `The solver failed unexpectedly (${text}). The sketch is unchanged.` };
}

export class SolverHost {
  private modP: Promise<PgModule> | null = null;
  private readonly sessions = new Map<number, DragSession>();
  private nextSession = 1;
  private chain: Promise<unknown> = Promise.resolve();
  /** Number of planegcs modules recreated after a WASM abort. */
  recreated = 0;
  /** Id of the newest solve request received. Older solves stop when it changes. */
  private latestSolve = 0;

  constructor(private readonly load: ModuleLoader) {}

  get openSessions(): number {
    return this.sessions.size;
  }

  /**
   * Handles one request. Requests are serialised, so a retry never interleaves with another request.
   * `accepted` is called once the worker starts the request (after the planegcs module is ready, for requests that need
   * it). The client's time limit for a request starts there, so time spent behind another request does not count.
   */
  handle(msg: RequestMessage, accepted?: (id: number) => void): Promise<ResponseMessage> {
    if (msg.op === 'solve') this.latestSolve = msg.id;
    const run = this.chain.then(() => this.process(msg, accepted));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private module(): Promise<PgModule> {
    if (!this.modP) {
      this.modP = this.load().catch((e: unknown) => {
        this.modP = null;
        throw e;
      });
    }
    return this.modP;
  }

  private recreate(): void {
    this.modP = null;
    this.sessions.clear();
    this.recreated++;
  }

  private async process(msg: RequestMessage, accepted?: (id: number) => void): Promise<ResponseMessage> {
    if (msg.op === 'solve' && this.latestSolve !== msg.id) {
      accepted?.(msg.id);
      const p = msg.payload as OpMap['solve']['req'];
      return { id: msg.id, ok: true, result: supersededResult(p.sketch) };
    }
    if (msg.op !== 'suggest') {
      // Loading planegcs is part of the start, not of the request's own time. A failed load is reported by dispatch.
      await this.module().catch(() => undefined);
    }
    accepted?.(msg.id);
    try {
      return { id: msg.id, ok: true, result: await this.dispatch(msg, false) };
    } catch (e) {
      if (!isWasmAbort(e)) return failure(msg.id, e);
      this.recreate();
      if (msg.op !== 'solve') return failure(msg.id, e);
      try {
        return { id: msg.id, ok: true, result: await this.dispatch(msg, true) };
      } catch (e2) {
        return failure(msg.id, e2);
      }
    }
  }

  private async dispatch(msg: RequestMessage, afterAbort: boolean): Promise<unknown> {
    switch (msg.op as keyof OpMap) {
      case 'solve': {
        const p = msg.payload as OpMap['solve']['req'];
        const id = msg.id;
        return solveSketch(await this.module(), p.sketch, {
          afterAbort,
          changed: p.changed,
          previous: p.previous,
          superseded: () => this.latestSolve !== id,
        });
      }
      case 'suggest': {
        const p = msg.payload as OpMap['suggest']['req'];
        return suggestConstraints(p.sketch, p.entityId, p.tol);
      }
      case 'dragBegin': {
        const p = msg.payload as OpMap['dragBegin']['req'];
        // A new drag ends any previous session of this host.
        for (const [id, s] of this.sessions) {
          s.end();
          this.sessions.delete(id);
        }
        const b = beginDrag(await this.module(), p.sketch, p.handle, p.grab);
        if (!b.ok) return { ok: false, diagnostics: b.diagnostics };
        const session = this.nextSession++;
        this.sessions.set(session, b.session);
        return { ok: true, session, pinMode: b.pinMode, diagnostics: b.diagnostics };
      }
      case 'dragMove': {
        const p = msg.payload as OpMap['dragMove']['req'];
        const s = this.sessions.get(p.session);
        if (!s) throw new Error('no drag is open with that id');
        return s.move(p.pointer);
      }
      case 'dragEnd': {
        const p = msg.payload as OpMap['dragEnd']['req'];
        const s = this.sessions.get(p.session);
        if (!s) return null;
        this.sessions.delete(p.session);
        return s.end();
      }
    }
    throw new Error(`unknown operation ${String(msg.op)}`);
  }
}

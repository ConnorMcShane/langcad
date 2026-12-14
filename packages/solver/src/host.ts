// Request dispatcher used by the worker, and by tests that run the same code in-process.
// Holds planegcs and the open drag sessions. Every failure is turned into a plain message; nothing is thrown out.

import { beginDrag, type DragSession } from './drag';
import { suggestConstraints } from './suggest';
import { solveSketch } from './solve';
import type { PgModule } from './planegcs';
import type { OpMap, RequestMessage, ResponseMessage } from './protocol';

export class SolverHost {
  private readonly sessions = new Map<number, DragSession>();
  private nextSession = 1;

  constructor(private readonly mod: PgModule) {}

  handle(msg: RequestMessage): ResponseMessage {
    try {
      const result = this.dispatch(msg);
      return { id: msg.id, ok: true, result };
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      return { id: msg.id, ok: false, error: `The solver failed unexpectedly (${text}). The sketch is unchanged.` };
    }
  }

  get openSessions(): number {
    return this.sessions.size;
  }

  private dispatch(msg: RequestMessage): unknown {
    switch (msg.op as keyof OpMap) {
      case 'solve': {
        const p = msg.payload as OpMap['solve']['req'];
        return solveSketch(this.mod, p.sketch);
      }
      case 'suggest': {
        const p = msg.payload as OpMap['suggest']['req'];
        return suggestConstraints(p.sketch, p.entityId, p.tol);
      }
      case 'dragBegin': {
        const p = msg.payload as OpMap['dragBegin']['req'];
        const b = beginDrag(this.mod, p.sketch, p.handle, p.grab);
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

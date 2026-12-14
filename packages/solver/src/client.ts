// Typed promise client for the solver worker. Browser code imports this. It works with a real Worker or any
// object with postMessage and onmessage, so tests can run it in-process.
//
// Latest-wins for drags: at most one drag move is in flight. Moves issued while it is in flight replace each
// other, so only the newest pointer position is sent next. A replaced move resolves as 'superseded'.

import type { ConstraintSuggestion, DragFrame, DragHandle, Point2, SketchInput, SolveResult, SuggestTolerances } from './types';
import type { DragBeginWire, OpMap, RequestMessage, ResponseMessage } from './protocol';

export interface MessageEndpoint {
  postMessage(message: unknown): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  terminate?(): void;
}

export type DragMoveResult =
  | { readonly kind: 'applied'; readonly frame: DragFrame }
  | { readonly kind: 'superseded' }
  | { readonly kind: 'error'; readonly message: string };

export type DragBeginResult = DragBeginWire;

export interface SolverClient {
  solve(sketch: SketchInput): Promise<SolveResult>;
  suggest(sketch: SketchInput, entityId: string, tol: SuggestTolerances): Promise<ConstraintSuggestion[]>;
  drag: {
    begin(sketch: SketchInput, handle: DragHandle, grab: Point2): Promise<DragBeginResult>;
    move(pointer: Point2): Promise<DragMoveResult>;
    end(): Promise<DragFrame | null>;
  };
  dispose(): void;
}

interface Pending {
  readonly resolve: (v: unknown) => void;
  readonly reject: (e: Error) => void;
}

export function createSolverClient(endpoint: MessageEndpoint): SolverClient {
  let nextId = 1;
  const calls = new Map<number, Pending>();
  let disposed = false;

  endpoint.onmessage = (ev) => {
    const msg = ev.data as ResponseMessage;
    const p = calls.get(msg.id);
    if (!p) return;
    calls.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error));
    if (dragInFlight && dragInFlight.id === msg.id) {
      const done = dragInFlight;
      dragInFlight = null;
      if (msg.ok) done.resolve({ kind: 'applied', frame: msg.result as DragFrame });
      else done.resolve({ kind: 'error', message: msg.error });
      pumpDrag();
    }
  };

  function call<K extends keyof OpMap>(op: K, payload: OpMap[K]['req']): Promise<OpMap[K]['res']> {
    if (disposed) return Promise.reject(new Error('solver client has been disposed'));
    const id = nextId++;
    return new Promise<OpMap[K]['res']>((resolve, reject) => {
      calls.set(id, { resolve: resolve as (v: unknown) => void, reject });
      const msg: RequestMessage<K> = { id, op, payload };
      endpoint.postMessage(msg);
    });
  }

  // Drag channel with latest-wins.
  let sessionId: number | null = null;
  let dragInFlight: { id: number; resolve: (r: DragMoveResult) => void } | null = null;
  let pendingMove: { pointer: Point2; resolve: (r: DragMoveResult) => void } | null = null;

  function pumpDrag(): void {
    if (dragInFlight || !pendingMove || sessionId === null || disposed) return;
    const next = pendingMove;
    pendingMove = null;
    const id = nextId++;
    dragInFlight = { id, resolve: next.resolve };
    const msg: RequestMessage<'dragMove'> = { id, op: 'dragMove', payload: { session: sessionId, pointer: next.pointer } };
    calls.set(id, { resolve: () => undefined, reject: () => undefined });
    endpoint.postMessage(msg);
  }

  return {
    solve: (sketch) => call('solve', { sketch }).then((r) => r as SolveResult),
    suggest: (sketch, entityId, tol) => call('suggest', { sketch, entityId, tol }),
    drag: {
      async begin(sketch, handle, grab) {
        const r = await call('dragBegin', { sketch, handle, grab });
        if (r.ok) sessionId = r.session;
        else sessionId = null;
        pumpDrag();
        return r;
      },
      move(pointer) {
        return new Promise<DragMoveResult>((resolve) => {
          if (pendingMove) pendingMove.resolve({ kind: 'superseded' });
          pendingMove = { pointer, resolve };
          pumpDrag();
        });
      },
      async end() {
        if (pendingMove) {
          pendingMove.resolve({ kind: 'superseded' });
          pendingMove = null;
        }
        const s = sessionId;
        sessionId = null;
        if (s === null) return null;
        // Worker messages keep their order, so this runs after any move already in flight.
        return call('dragEnd', { session: s });
      },
    },
    dispose() {
      disposed = true;
      for (const p of calls.values()) p.reject(new Error('solver client disposed'));
      calls.clear();
      endpoint.terminate?.();
    },
  };
}

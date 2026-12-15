// Typed promise client for the solver worker. Browser code imports this. It works with a real Worker or any
// object with postMessage and onmessage, so tests can run it in-process.
//
// The client takes a factory, not an endpoint. The endpoint is created on first use. If it fails (an uncaught worker
// error, or a message that cannot be read), every pending call is rejected, the endpoint is terminated, and the next
// call creates a new one. An open drag does not survive a restart: its move resolves as an error, and the caller
// begins the drag again.
//
// Latest-wins for drags: at most one drag move is in flight. Moves issued while it is in flight replace each other,
// so only the newest pointer position is sent next. A replaced move resolves as 'superseded'.
// A new drag.begin ends the previous drag first.

import type { ConstraintSuggestion, DragFrame, DragHandle, Point2, SketchInput, SolveRequestOptions, SolveResult, SuggestTolerances } from './types';
import type { DragBeginWire, OpMap, RequestMessage, ResponseMessage } from './protocol';

export interface MessageEndpoint {
  postMessage(message: unknown): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  /** Uncaught error in the endpoint (for a Worker, its error event). */
  onerror?: ((ev: { message?: string }) => void) | null;
  /** A message arrived that could not be read. */
  onmessageerror?: ((ev: unknown) => void) | null;
  terminate?(): void;
}

export type DragMoveResult =
  | { readonly kind: 'applied'; readonly frame: DragFrame }
  | { readonly kind: 'superseded' }
  | { readonly kind: 'error'; readonly message: string };

export type DragBeginResult = DragBeginWire;

export interface SolverClient {
  solve(sketch: SketchInput, options?: SolveRequestOptions): Promise<SolveResult>;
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

export function createSolverClient(connect: () => MessageEndpoint): SolverClient {
  let nextId = 1;
  let disposed = false;
  let endpoint: MessageEndpoint | null = null;
  const calls = new Map<number, Pending>();

  let sessionId: number | null = null;
  let beginning = 0;
  let dragInFlight: { id: number; resolve: (r: DragMoveResult) => void } | null = null;
  let pendingMove: { pointer: Point2; resolve: (r: DragMoveResult) => void } | null = null;

  /** Rejects every pending call and drag, terminates the endpoint. The next call starts a new one. */
  function failAll(reason: string): void {
    const old = endpoint;
    endpoint = null;
    sessionId = null;
    for (const p of calls.values()) p.reject(new Error(reason));
    calls.clear();
    if (dragInFlight) {
      const d = dragInFlight;
      dragInFlight = null;
      d.resolve({ kind: 'error', message: reason });
    }
    if (pendingMove) {
      const m = pendingMove;
      pendingMove = null;
      m.resolve({ kind: 'error', message: reason });
    }
    old?.terminate?.();
  }

  function onReply(msg: ResponseMessage): void {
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
  }

  function ensure(): MessageEndpoint {
    if (endpoint) return endpoint;
    const ep = connect();
    endpoint = ep;
    ep.onmessage = (ev) => {
      if (endpoint === ep) onReply(ev.data as ResponseMessage);
    };
    ep.onerror = (ev) => {
      if (endpoint !== ep) return;
      const detail = ev?.message ? `: ${ev.message}` : '';
      failAll(`The solver worker failed${detail}. It will restart on the next request.`);
    };
    ep.onmessageerror = () => {
      if (endpoint !== ep) return;
      failAll('The solver worker sent a reply that could not be read. It will restart on the next request.');
    };
    return ep;
  }

  function call<K extends keyof OpMap>(op: K, payload: OpMap[K]['req']): Promise<OpMap[K]['res']> {
    if (disposed) return Promise.reject(new Error('solver client has been disposed'));
    let ep: MessageEndpoint;
    try {
      ep = ensure();
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
    const id = nextId++;
    return new Promise<OpMap[K]['res']>((resolve, reject) => {
      calls.set(id, { resolve: resolve as (v: unknown) => void, reject });
      const msg: RequestMessage<K> = { id, op, payload };
      ep.postMessage(msg);
    });
  }

  function pumpDrag(): void {
    if (dragInFlight || !pendingMove || sessionId === null || disposed) return;
    const next = pendingMove;
    pendingMove = null;
    const ep = ensure();
    const id = nextId++;
    dragInFlight = { id, resolve: next.resolve };
    const msg: RequestMessage<'dragMove'> = { id, op: 'dragMove', payload: { session: sessionId, pointer: next.pointer } };
    calls.set(id, { resolve: () => undefined, reject: () => undefined });
    ep.postMessage(msg);
  }

  return {
    solve: (sketch, options) => call('solve', { sketch, ...options }).then((r) => r as SolveResult),
    suggest: (sketch, entityId, tol) => call('suggest', { sketch, entityId, tol }),
    drag: {
      async begin(sketch, handle, grab) {
        // A new drag ends the previous one: its queued move is superseded, and the worker closes its session.
        if (pendingMove) {
          const m = pendingMove;
          pendingMove = null;
          m.resolve({ kind: 'superseded' });
        }
        const prev = sessionId;
        sessionId = null;
        beginning++;
        try {
          if (prev !== null) await call('dragEnd', { session: prev }).catch(() => null);
          const r = await call('dragBegin', { sketch, handle, grab });
          sessionId = r.ok ? r.session : null;
          return r;
        } finally {
          beginning--;
          pumpDrag();
        }
      },
      move(pointer) {
        if (sessionId === null && beginning === 0) {
          return Promise.resolve({ kind: 'error', message: 'No drag is in progress.' });
        }
        return new Promise<DragMoveResult>((resolve) => {
          if (pendingMove) pendingMove.resolve({ kind: 'superseded' });
          pendingMove = { pointer, resolve };
          pumpDrag();
        });
      },
      async end() {
        if (pendingMove) {
          const m = pendingMove;
          pendingMove = null;
          m.resolve({ kind: 'superseded' });
        }
        const s = sessionId;
        sessionId = null;
        if (s === null) return null;
        // Worker messages keep their order, so this runs after any move already in flight.
        return call('dragEnd', { session: s }).catch(() => null);
      },
    },
    dispose() {
      disposed = true;
      failAll('solver client disposed');
    },
  };
}

// Typed promise client for the solver worker. Browser code imports this. It works with a real Worker or any
// object with postMessage and onmessage, so tests can run it in-process.
//
// The client takes a factory, not an endpoint. The endpoint is created on first use.
//
// Time limits. The worker acknowledges each request when it starts it (protocol.ts). Only the oldest unanswered
// request has a timer, as the worker answers in order:
//   - before its acknowledgement the request gets the ack limit (the worker should be idle);
//   - after it, the request gets its own time limit (`timeoutMs`, default DEFAULT_SOLVE_TIMEOUT_MS).
// A request that exceeds a limit fails with SolverFailure (TIMED_OUT or NOT_STARTED). A planegcs call cannot be
// interrupted, so the worker is stopped and a new one is started. Requests queued behind the failed one are sent to
// the new worker again, so they still get answers. Drag sessions do not survive a restart: their moves resolve as
// errors, and the caller begins the drag again.
//
// Cancellation. A solve given an AbortSignal that aborts is failed with CANCELLED. A running solve cannot be
// interrupted either, so the worker is restarted in the same way, and queued requests are re-sent.
//
// A worker error or a reply that cannot be read fails the request that was running with WORKER_FAILED, and the rest
// are re-sent to a new worker. Every pending call therefore settles: nothing waits for a worker that is gone.
//
// Latest-wins for drags: at most one drag move is in flight. Moves issued while it is in flight replace each other,
// so only the newest pointer position is sent next. A replaced move resolves as 'superseded'.
// A new drag.begin ends the previous drag first.

import type { ConstraintSuggestion, DragFrame, DragHandle, Point2, SketchInput, SolveRequestOptions, SolveResult, SuggestTolerances } from './types';
import type { DragBeginWire, Op, OpMap, RequestMessage, ResponseMessage, WorkerMessage } from './protocol';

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

/** Default time limit for a request once the worker has started it: one regeneration should take far less. */
export const DEFAULT_SOLVE_TIMEOUT_MS = 1000;
/** Default time for the worker to start a request. It should be idle; the first request also loads planegcs. */
export const DEFAULT_ACK_TIMEOUT_MS = 5000;

export interface SolverClientOptions {
  /** How long the oldest unanswered request may wait for the worker to start it, in ms. */
  readonly ackTimeoutMs?: number;
  /** Default time limit for a request once started, in ms. A call can set its own. */
  readonly timeoutMs?: number;
}

export interface SolveCallOptions {
  /** Aborting cancels the request (see the header). */
  readonly signal?: AbortSignal;
  /** Time limit for this request once started, in ms. Default: the client's timeoutMs. */
  readonly timeoutMs?: number;
}

/**
 * Why a request failed without an answer from the solver. Recognised by name and reason, never by class.
 *   TIMED_OUT      the worker started the request and did not answer within its limit; the worker was restarted.
 *   NOT_STARTED    the worker did not acknowledge the request within the ack limit; the worker was restarted.
 *   WORKER_FAILED  the worker stopped with an error, or sent a reply that could not be read, or could not be started.
 *   CANCELLED      the caller aborted the request.
 *   DISPOSED       the client was shut down.
 */
export type SolverFailureReason = 'TIMED_OUT' | 'NOT_STARTED' | 'WORKER_FAILED' | 'CANCELLED' | 'DISPOSED';

export class SolverFailure extends Error {
  readonly reason: SolverFailureReason;
  /** The limit that was exceeded, in ms, for TIMED_OUT and NOT_STARTED. */
  readonly limitMs: number | null;

  constructor(reason: SolverFailureReason, message: string, limitMs: number | null = null) {
    super(message);
    this.name = 'SolverFailure';
    this.reason = reason;
    this.limitMs = limitMs;
  }
}

/** True for a SolverFailure, recognised by name and reason. */
export function isSolverFailure(e: unknown): e is SolverFailure {
  if (typeof e !== 'object' || e === null) return false;
  const x = e as { name?: unknown; reason?: unknown };
  return x.name === 'SolverFailure' && typeof x.reason === 'string';
}

export interface SolverClient {
  solve(sketch: SketchInput, options?: SolveRequestOptions, call?: SolveCallOptions): Promise<SolveResult>;
  suggest(sketch: SketchInput, entityId: string, tol: SuggestTolerances): Promise<ConstraintSuggestion[]>;
  drag: {
    begin(sketch: SketchInput, handle: DragHandle, grab: Point2): Promise<DragBeginResult>;
    move(pointer: Point2): Promise<DragMoveResult>;
    end(): Promise<DragFrame | null>;
  };
  dispose(): void;
}

interface Call {
  readonly id: number;
  readonly op: Op;
  readonly message: RequestMessage;
  readonly resolve: (v: unknown) => void;
  readonly reject: (e: Error) => void;
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
  /** True once the worker has started the request. */
  acked: boolean;
}

const DRAG_OPS: ReadonlySet<Op> = new Set<Op>(['dragBegin', 'dragMove', 'dragEnd']);
const CANCELLED_MESSAGE = 'The solve was cancelled because a newer change replaced it. The sketch is unchanged.';

function limitText(ms: number): string {
  return ms >= 1000 ? `${ms / 1000} s` : `${ms} ms`;
}

function failureFor(reason: SolverFailureReason, detail: string, limitMs: number | null): SolverFailure {
  switch (reason) {
    case 'TIMED_OUT':
      return new SolverFailure(reason, `The solve ran for more than ${limitText(limitMs ?? 0)}, so the solver was stopped and restarted. The sketch is unchanged.`, limitMs);
    case 'NOT_STARTED':
      return new SolverFailure(reason, `The solver did not start the solve within ${limitText(limitMs ?? 0)}, so it was restarted. The sketch is unchanged.`, limitMs);
    case 'CANCELLED':
      return new SolverFailure(reason, CANCELLED_MESSAGE);
    case 'DISPOSED':
      return new SolverFailure(reason, 'The solver has been shut down.');
    case 'WORKER_FAILED':
      return new SolverFailure(reason, `The solver stopped unexpectedly (${detail}). The sketch is unchanged; the solver restarts on the next request.`);
  }
}

function detailOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function createSolverClient(connect: () => MessageEndpoint, options: SolverClientOptions = {}): SolverClient {
  const ackTimeoutMs = options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_SOLVE_TIMEOUT_MS;
  let nextId = 1;
  let disposed = false;
  let endpoint: MessageEndpoint | null = null;
  /** Unanswered requests in send order. The first one is the one the worker is running or runs next. */
  const calls = new Map<number, Call>();
  /** The timer of the oldest unanswered request, for its current stage (waiting for the start, or running). */
  let head: { call: Call; stage: 'ack' | 'run'; timer: ReturnType<typeof setTimeout> } | null = null;

  let sessionId: number | null = null;
  let beginning = 0;
  let moveInFlight: { resolve: (r: DragMoveResult) => void } | null = null;
  let pendingMove: { pointer: Point2; resolve: (r: DragMoveResult) => void } | null = null;

  function clearHead(): void {
    if (head) clearTimeout(head.timer);
    head = null;
  }

  /** Arms the limit of the oldest unanswered request for its current stage. */
  function armHead(): void {
    const first = calls.values().next().value as Call | undefined;
    if (!first) {
      clearHead();
      return;
    }
    const stage = first.acked ? 'run' : 'ack';
    if (head && head.call === first && head.stage === stage) return;
    clearHead();
    const limit = first.acked ? first.timeoutMs : ackTimeoutMs;
    const timer = setTimeout(() => onLimit(first, stage, limit), limit);
    head = { call: first, stage, timer };
  }

  function onLimit(c: Call, stage: 'ack' | 'run', limit: number): void {
    if (calls.get(c.id) !== c) return;
    head = null;
    recover(c, stage === 'ack' ? 'NOT_STARTED' : 'TIMED_OUT', '', limit);
  }

  /** Removes a call from the table and drops its abort listener. Returns false if it was not pending. */
  function detach(c: Call): boolean {
    if (!calls.delete(c.id)) return false;
    if (c.signal && c.onAbort) c.signal.removeEventListener('abort', c.onAbort);
    c.onAbort = undefined;
    if (head && head.call === c) clearHead();
    return true;
  }

  function settleWithResponse(msg: ResponseMessage): void {
    const c = calls.get(msg.id);
    if (!c) return;
    detach(c);
    if (msg.ok) c.resolve(msg.result);
    else c.reject(new Error(msg.error));
    armHead();
  }

  function onAck(id: number): void {
    const c = calls.get(id);
    if (!c || c.acked) return;
    c.acked = true;
    armHead();
  }

  function onWire(data: WorkerMessage | undefined): void {
    if (!data || typeof data !== 'object') return;
    if ('ack' in data && data.ack === true) onAck(data.id);
    else settleWithResponse(data as ResponseMessage);
  }

  /**
   * Stops the current worker and fails the victim (the call that caused the failure, by default the oldest). Drag
   * sessions end with the worker. Every other pending solve or suggestion is sent again to a new worker, in order.
   */
  function recover(victim: Call | null, reason: SolverFailureReason, detail: string, limitMs: number | null = null): void {
    const old = endpoint;
    endpoint = null;
    clearHead();
    const target = victim ?? (calls.values().next().value as Call | undefined) ?? null;
    const requeue: Call[] = [];
    const doomed: Call[] = [];
    for (const c of calls.values()) {
      if (c === target || DRAG_OPS.has(c.op)) doomed.push(c);
      else requeue.push(c);
    }
    calls.clear();
    for (const c of requeue) {
      // Sent again to a new worker: it must be started there before its own limit applies.
      c.acked = false;
      calls.set(c.id, c);
    }
    for (const c of doomed) detach(c);

    sessionId = null;
    const dragLost = `${detail || 'the solver was restarted'}`;
    if (moveInFlight) {
      const m = moveInFlight;
      moveInFlight = null;
      m.resolve({ kind: 'error', message: failureFor(reason, dragLost, limitMs).message });
    }
    if (pendingMove) {
      const m = pendingMove;
      pendingMove = null;
      m.resolve({ kind: 'error', message: failureFor(reason, dragLost, limitMs).message });
    }
    for (const c of doomed) {
      c.reject(c === target ? failureFor(reason, detail, limitMs) : new SolverFailure('WORKER_FAILED', `The drag ended because the solver was restarted (${reason === 'WORKER_FAILED' ? detail : reason.toLowerCase()}). The sketch is unchanged.`));
    }
    try {
      old?.terminate?.();
    } catch {
      /* a worker that cannot be terminated is dropped all the same */
    }

    if (requeue.length > 0 && !disposed) {
      try {
        ensure();
      } catch (e) {
        for (const c of [...calls.values()]) {
          detach(c);
          c.reject(new SolverFailure('WORKER_FAILED', `The solver could not be started (${detailOf(e)}). The sketch is unchanged.`));
        }
        return;
      }
      for (const c of [...calls.values()]) post(c);
    }
    armHead();
  }

  function post(c: Call): void {
    const ep = endpoint;
    if (!ep) return;
    try {
      ep.postMessage(c.message);
    } catch (e) {
      // The message did not leave, so the worker is fine. Only this call fails.
      detach(c);
      c.reject(new SolverFailure('WORKER_FAILED', `The request could not be sent to the solver (${detailOf(e)}). The sketch is unchanged.`));
    }
  }

  function ensure(): MessageEndpoint {
    if (endpoint) return endpoint;
    const ep = connect();
    endpoint = ep;
    ep.onmessage = (ev) => {
      if (endpoint === ep) onWire(ev.data as WorkerMessage | undefined);
    };
    ep.onerror = (ev) => {
      if (endpoint !== ep) return;
      recover(null, 'WORKER_FAILED', ev?.message ? ev.message : 'an uncaught error in the worker');
    };
    ep.onmessageerror = () => {
      if (endpoint !== ep) return;
      recover(null, 'WORKER_FAILED', 'the solver sent a reply that could not be read');
    };
    return ep;
  }

  function send<K extends keyof OpMap>(op: K, payload: OpMap[K]['req'], opts: SolveCallOptions = {}): Promise<OpMap[K]['res']> {
    if (disposed) return Promise.reject(failureFor('DISPOSED', '', null));
    if (opts.signal?.aborted) return Promise.reject(failureFor('CANCELLED', '', null));
    const id = nextId++;
    return new Promise<OpMap[K]['res']>((resolve, reject) => {
      const c: Call = {
        id,
        op,
        message: { id, op, payload } as RequestMessage,
        resolve: resolve as (v: unknown) => void,
        reject,
        timeoutMs: opts.timeoutMs ?? defaultTimeoutMs,
        signal: opts.signal,
        onAbort: undefined,
        acked: false,
      };
      if (opts.signal) {
        c.onAbort = () => {
          if (calls.get(c.id) === c) recover(c, 'CANCELLED', '');
        };
        opts.signal.addEventListener('abort', c.onAbort, { once: true });
      }
      calls.set(id, c);
      try {
        ensure();
      } catch (e) {
        detach(c);
        reject(new SolverFailure('WORKER_FAILED', `The solver could not be started (${detailOf(e)}). The sketch is unchanged.`));
        return;
      }
      post(c);
      armHead();
    });
  }

  function pumpDrag(): void {
    if (moveInFlight || !pendingMove || sessionId === null || disposed) return;
    const next = pendingMove;
    pendingMove = null;
    const flight = { resolve: next.resolve };
    moveInFlight = flight;
    send('dragMove', { session: sessionId, pointer: next.pointer }).then(
      (frame) => finishMove(flight, { kind: 'applied', frame }),
      (e: Error) => finishMove(flight, { kind: 'error', message: e.message }),
    );
  }

  function finishMove(flight: { resolve: (r: DragMoveResult) => void }, result: DragMoveResult): void {
    if (moveInFlight === flight) moveInFlight = null;
    flight.resolve(result);
    pumpDrag();
  }

  return {
    solve: (sketch, options, call) => send('solve', { sketch, ...(options ?? {}) }, call),
    suggest: (sketch, entityId, tol) => send('suggest', { sketch, entityId, tol }),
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
          if (prev !== null) await send('dragEnd', { session: prev }).catch(() => null);
          const r = await send('dragBegin', { sketch, handle, grab });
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
        return send('dragEnd', { session: s }).catch(() => null);
      },
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const old = endpoint;
      endpoint = null;
      clearHead();
      for (const c of [...calls.values()]) {
        detach(c);
        c.reject(failureFor('DISPOSED', '', null));
      }
      sessionId = null;
      if (moveInFlight) {
        const m = moveInFlight;
        moveInFlight = null;
        m.resolve({ kind: 'error', message: 'solver client disposed' });
      }
      if (pendingMove) {
        const m = pendingMove;
        pendingMove = null;
        m.resolve({ kind: 'error', message: 'solver client disposed' });
      }
      try {
        old?.terminate?.();
      } catch {
        /* nothing more to do */
      }
    },
  };
}

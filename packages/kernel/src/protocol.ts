/** Messages between the client and the kernel worker. Plain data only, so they structured-clone. */
import type { SerializedKernelError } from './errors.js';

/** Session methods a client may call. Each returns plain data or typed arrays. */
export const SESSION_METHODS = [
  'run',
  'release',
  'dispose',
  'stats',
  'properties',
  'measure',
  'distance',
  'describe',
  'tessellate',
  'exportStep',
  'importStep',
  'exportStl',
  'exportStepParts',
  'exportStlParts',
  'importStl',
  'importFile',
  'inspectImport',
] as const;

export type SessionMethod = (typeof SESSION_METHODS)[number];

export interface RequestMessage {
  type: 'request';
  id: number;
  method: SessionMethod;
  args: unknown[];
}

export interface CancelMessage {
  type: 'cancel';
  id: number;
}

/**
 * First message the client sends to a new worker: the id its session must use. The client chooses it, so
 * the id is known before the worker has built anything, and a restarted worker always has a new one.
 */
export interface InitMessage {
  type: 'init';
  sessionId: string;
}

export type ToWorker = InitMessage | RequestMessage | CancelMessage;

export type FromWorker =
  /** Sent once the session exists. Carries its id, which prefixes every token. */
  | { type: 'ready'; sessionId: string }
  /** Progress of a running import, between its phases. Sent to the request it belongs to. */
  | { type: 'progress'; id: number; phase: string; detail?: string }
  /**
   * The worker has taken the request and is about to compute it, sent before any WASM call. A worker that is
   * busy in WASM cannot answer a heartbeat, but it has already acknowledged, so the client's operation limit
   * is the only wait that matters from then on.
   */
  | { type: 'ack'; id: number }
  | { type: 'response'; id: number; ok: true; value: unknown }
  | { type: 'response'; id: number; ok: false; error: SerializedKernelError }
  /** Reply to a cancel. `cancelled` is true only if the request was still queued and has been dropped. */
  | { type: 'cancel-ack'; id: number; cancelled: boolean };

/** The part of a DOM or Node worker the client uses. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message' | 'error', listener: (event: { data?: unknown; message?: string }) => void): void;
}

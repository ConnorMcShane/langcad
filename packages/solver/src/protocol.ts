// Message protocol between the client and the worker. Plain data only: no planegcs types, no functions.
//
// For every request the worker sends an acknowledgement (`ack: true`) when it starts the request, and then exactly one
// response. The client uses the acknowledgement to tell "queued behind another call" from "running too long": a
// request's time limit starts only when it is acknowledged (see client.ts).

import type { ConstraintSuggestion, Diagnostic, DragFrame, DragHandle, Id, Point2, SketchInput, SolveResult, SuggestTolerances } from './types';

export type DragBeginWire =
  | { readonly ok: true; readonly session: number; readonly pinMode: 'driving' | 'temporary'; readonly diagnostics: readonly Diagnostic[] }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

export interface OpMap {
  solve: { req: { sketch: SketchInput; changed?: readonly Id[]; previous?: SketchInput }; res: SolveResult };
  suggest: { req: { sketch: SketchInput; entityId: string; tol: SuggestTolerances }; res: ConstraintSuggestion[] };
  dragBegin: { req: { sketch: SketchInput; handle: DragHandle; grab: Point2 }; res: DragBeginWire };
  dragMove: { req: { session: number; pointer: Point2 }; res: DragFrame };
  dragEnd: { req: { session: number }; res: DragFrame | null };
}

export type Op = keyof OpMap;

export interface RequestMessage<K extends Op = Op> {
  readonly id: number;
  readonly op: K;
  readonly payload: OpMap[K]['req'];
}

export type ResponseMessage =
  | { readonly id: number; readonly ok: true; readonly result: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string };

/** Sent by the worker when it starts a request. Exactly one per request, before its response. */
export interface AckMessage {
  readonly id: number;
  readonly ack: true;
}

export type WorkerMessage = ResponseMessage | AckMessage;

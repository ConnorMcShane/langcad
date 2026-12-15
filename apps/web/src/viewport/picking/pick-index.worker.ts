/// <reference lib="webworker" />
import { buildPickIndexData, type PickIndexData } from './bvh-index';

/**
 * Worker entry for BVH builds. The request carries copies of one body's
 * positions and indices. The reply transfers the serialized BVH back, so the
 * expensive build never runs on the main thread. A cancel message marks a
 * queued request as superseded, so it is answered without building.
 */
export interface PickIndexRequest {
  id: number;
  positions: Float32Array;
  indices: Uint32Array;
}

export interface PickIndexCancel {
  cancel: number;
}

export interface PickIndexReply {
  id: number;
  ok: true;
  data: PickIndexData;
}

export interface PickIndexFailure {
  id: number;
  ok: false;
  message: string;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<PickIndexRequest | PickIndexCancel>) => void) | null;
  postMessage(message: PickIndexReply | PickIndexFailure, transfer: Transferable[]): void;
};

const cancelled = new Set<number>();

scope.onmessage = (event: MessageEvent<PickIndexRequest | PickIndexCancel>) => {
  const message = event.data;
  if ('cancel' in message) {
    cancelled.add(message.cancel);
    return;
  }
  const { id, positions, indices } = message;
  if (cancelled.delete(id)) {
    scope.postMessage({ id, ok: false, message: 'superseded' }, []);
    return;
  }
  try {
    const data = buildPickIndexData(positions, indices);
    const transfer: Transferable[] = [...data.roots, data.indirectBuffer.buffer as ArrayBuffer];
    scope.postMessage({ id, ok: true, data }, transfer);
  } catch (err) {
    scope.postMessage({ id, ok: false, message: err instanceof Error ? err.message : String(err) }, []);
  }
};

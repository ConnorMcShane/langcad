// The messages between the app and the print check's worker (P7-05), and the helpers both sides use. No side effects, so the
// main thread can import it without starting a worker.
import type { PartPrintReport, PrintFace, PrintOptions, PrintPart } from './print-checks';

/** One part as the worker receives it: its tessellation as typed arrays, and its faces as plain data. */
export interface SerializedPart {
  readonly bodyId: string;
  readonly name: string;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly triangleFace: Uint32Array;
  readonly faces: readonly PrintFace[];
  readonly kernelValid: boolean;
}

export type PrintRequest = { readonly type: 'run'; readonly id: number; readonly parts: readonly SerializedPart[]; readonly options: PrintOptions };
export type PrintCancel = { readonly type: 'cancel'; readonly id: number };
export type PrintMessage = PrintRequest | PrintCancel;

export type PrintReply =
  | { readonly type: 'progress'; readonly id: number; readonly fraction: number; readonly stage: string }
  | { readonly type: 'done'; readonly id: number; readonly reports: readonly PartPrintReport[] }
  | { readonly type: 'cancelled'; readonly id: number }
  | { readonly type: 'failed'; readonly id: number; readonly message: string };

/** The parts as the checks read them, from the received arrays. */
export function partsFromSerialized(parts: readonly SerializedPart[]): PrintPart[] {
  return parts.map((p) => ({
    bodyId: p.bodyId,
    name: p.name,
    mesh: { positions: p.positions, normals: p.normals, indices: p.indices, triangleFace: p.triangleFace },
    faces: p.faces,
    kernelValid: p.kernelValid,
  }));
}

/** Every buffer a request carries, so the post can transfer them rather than copy them. */
export function transferListOf(parts: readonly SerializedPart[]): ArrayBuffer[] {
  return parts.flatMap((p) => [p.positions.buffer, p.normals.buffer, p.indices.buffer, p.triangleFace.buffer] as ArrayBuffer[]);
}

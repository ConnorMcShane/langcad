// Built bodies to a file: 3MF and STL for printing, STEP for other CAD programs, GLB and OBJ for pictures. The app's export window and the
// command line both use this.
//
//   - STL: every body in one binary file. The bodies are not fused, so each keeps its own closed surface.
//   - STEP: each body is a named product under one top product named after the project. A single body is one product with that name.
//   - 3MF: each body is one named object, in millimetres, welded from the same triangles as the STL.
//   - GLB: each body is a named node. glTF is in metres with Y up, and the writer converts to that.
//   - OBJ: each body is a named object. OBJ has no unit, so the file's header says millimetres and Z up.

import type { Bounds, ShapeToken } from '@cad/document';
import type { KernelClient } from '@cad/kernel';
import type { Plate } from './lay';
import type { MeshPart } from './mesh';
import { meshFromBinaryStl } from './stl-mesh';
import { writeMeshFormat, writeThreeMf, type MeshFormatRequest, type ThreeMfRequest } from './writers';

export type { Plate } from './lay';

export const FILE_FORMATS = ['3mf', 'stl', 'step', 'glb', 'obj'] as const;
export type FileFormat = (typeof FILE_FORMATS)[number];
export type MeshQuality = 'draft' | 'normal' | 'fine';

/**
 * How fine the triangles are. `fraction` is the largest distance from the true surface as a share of the diagonal of the parts together, so
 * it scales with them. `angular` is the largest angle in radians between neighbouring facets. Draft is small and quick; Fine keeps a hole's
 * circle within a few hundredths of a percent of its area.
 */
export const QUALITY: Readonly<Record<MeshQuality, { readonly label: string; readonly fraction: number; readonly angular: number }>> = {
  draft: { label: 'Draft', fraction: 0.004, angular: 0.5 },
  normal: { label: 'Normal', fraction: 0.001, angular: 0.25 },
  fine: { label: 'Fine', fraction: 0.00025, angular: 0.12 },
};
/** Finer than 1 µm is wasted, and coarser than 1 mm would show facets on any part. */
const DEFLECTION_MIN_MM = 0.001;
const DEFLECTION_MAX_MM = 1;

/** The largest distance from the true surface in mm, for a quality and the parts' size. */
export function deflectionFor(quality: MeshQuality, bounds: readonly Bounds[]): number {
  if (bounds.length === 0) throw new RangeError('no bodies to write');
  const size = [0, 1, 2].map((i) => Math.max(...bounds.map((b) => b.max[i]!)) - Math.min(...bounds.map((b) => b.min[i]!)));
  return Math.min(DEFLECTION_MAX_MM, Math.max(DEFLECTION_MIN_MM, Math.hypot(...size) * QUALITY[quality].fraction));
}

export interface FileBody {
  readonly token: ShapeToken;
  readonly name: string;
  readonly bounds: Bounds;
  /** Its colour, as '#rrggbb'. Written to 3MF and GLB. */
  readonly color?: string;
}

export interface FileRequest {
  readonly bodies: readonly FileBody[];
  readonly format: FileFormat;
  readonly quality?: MeshQuality;
  readonly title: string;
  /** The program that writes the file, named in 3MF and GLB. */
  readonly application: string;
  /** For 3MF and STL: lays the parts out on the plate of this printer, each the way up it prints best. */
  readonly plate?: Plate;
}

export interface FileOptions {
  /** Cancels. A kernel job that runs is finished and its bytes are dropped. Rejects with the signal's reason. */
  readonly signal?: AbortSignal;
  /** Where the 3MF, GLB and OBJ writers run. In place by default; the app gives its workers. */
  readonly threeMf?: (request: ThreeMfRequest, signal?: AbortSignal) => Promise<Uint8Array>;
  readonly meshFormat?: (request: MeshFormatRequest, signal?: AbortSignal) => Promise<Uint8Array>;
}

export async function writeBodies(client: KernelClient, request: FileRequest, options: FileOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { bodies, format, title, application } = request;
  const { signal } = options;
  const call = signal ? { signal } : {};
  if (bodies.length === 0) throw new RangeError('no bodies to write');
  if (format === 'step') {
    const text = await client.exportStepParts(bodies.map((b) => ({ token: b.token, name: b.name })), title, call);
    return new TextEncoder().encode(text);
  }
  const quality = request.quality ?? 'normal';
  const deflection = deflectionFor(quality, bodies.map((b) => b.bounds));
  const stlOf = (tokens: readonly ShapeToken[]): Promise<Uint8Array> => client.exportStlParts(tokens, deflection, QUALITY[quality].angular, call);
  const plate = request.plate ? { plate: request.plate } : {};
  if (format === 'stl' && !request.plate) return (await stlOf(bodies.map((b) => b.token))) as Uint8Array<ArrayBuffer>;
  // One STL for each body, so that each stays an object with its own name and colour.
  const stls: { name: string; color?: string; bytes: Uint8Array }[] = [];
  for (const b of bodies) {
    stls.push({ name: b.name, ...(b.color ? { color: b.color } : {}), bytes: await stlOf([b.token]) });
    signal?.throwIfAborted();
  }
  if (format === '3mf') {
    const parts = stls.map(({ bytes, ...p }) => ({ ...p, stl: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }));
    return (await (options.threeMf ?? writeThreeMf)({ parts, application, title, ...plate }, signal)) as Uint8Array<ArrayBuffer>;
  }
  const parts = stls.map(({ bytes, ...p }): MeshPart => ({ ...p, ...meshFromBinaryStl(bytes) }));
  const write = options.meshFormat ?? (async (r: MeshFormatRequest) => writeMeshFormat(r));
  return (await write({ format, parts, generator: application, title, ...plate }, signal)) as Uint8Array<ArrayBuffer>;
}

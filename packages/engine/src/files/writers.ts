// The writers of 3MF, GLB and OBJ files, as plain functions from messages to bytes, so that they run in a worker as well as in place.
// They use no kernel.

import { writeGlb } from './glb';
import type { MeshPart } from './mesh';
import { writeObj } from './obj';
import { buildThreeMf, weldBinaryStl, type ThreeMfPart } from './threemf';

export { zipEntries, type ZipEntry } from './zip';

export interface ThreeMfRequest {
  /** Each body as the binary STL the kernel writes. */
  readonly parts: readonly { readonly name: string; readonly stl: ArrayBuffer; readonly color?: string }[];
  readonly application: string;
  readonly title: string;
}

export async function writeThreeMf(request: ThreeMfRequest): Promise<Uint8Array> {
  const parts: ThreeMfPart[] = request.parts.map((p) => ({ name: p.name, ...(p.color ? { color: p.color } : {}), mesh: weldBinaryStl(new Uint8Array(p.stl)) }));
  return buildThreeMf({ parts, application: request.application, title: request.title });
}

export interface MeshFormatRequest {
  readonly format: 'glb' | 'obj';
  readonly parts: readonly MeshPart[];
  /** The application's name, written into the file's generator field. */
  readonly generator: string;
  /** The project's name, written as a comment in OBJ. */
  readonly title: string;
}

export function writeMeshFormat(request: MeshFormatRequest): Uint8Array {
  if (request.format === 'glb') return writeGlb(request.parts, { generator: request.generator });
  return writeObj(request.parts, { title: request.title, generator: request.generator });
}

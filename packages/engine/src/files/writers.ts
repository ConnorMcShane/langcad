// The writers of 3MF, GLB and OBJ files, as plain functions from messages to bytes, so that they run in a worker as well as in place.
// They use no kernel.

import { writeGlb } from './glb';
import { layOut, type Plate } from './lay';
import type { MeshPart } from './mesh';
import { writeObj } from './obj';
import { writeStl } from './stl-mesh';
import { buildThreeMf, weldBinaryStl, type ThreeMfPart } from './threemf';

export { zipEntries, type ZipEntry } from './zip';

export interface ThreeMfRequest {
  /** Each body as the binary STL the kernel writes. */
  readonly parts: readonly { readonly name: string; readonly stl: ArrayBuffer; readonly color?: string }[];
  readonly application: string;
  readonly title: string;
  /** Lays the parts out on this plate, each the way up it prints best. Without it they stay where they are drawn. */
  readonly plate?: Plate;
}

export async function writeThreeMf(request: ThreeMfRequest): Promise<Uint8Array> {
  const drawn: ThreeMfPart[] = request.parts.map((p) => ({ name: p.name, ...(p.color ? { color: p.color } : {}), mesh: weldBinaryStl(new Uint8Array(p.stl)) }));
  const laid = request.plate ? layOut(drawn.map((p) => p.mesh), request.plate) : [];
  const parts = drawn.map((p, i) => (laid[i] ? { ...p, mesh: { ...p.mesh, positions: laid[i].positions }, shift: laid[i].shift } : p));
  return buildThreeMf({ parts, application: request.application, title: request.title });
}

export interface MeshFormatRequest {
  readonly format: 'glb' | 'obj' | 'stl';
  readonly parts: readonly MeshPart[];
  /** The application's name, written into the file's generator field. */
  readonly generator: string;
  /** The project's name, written as a comment in OBJ. */
  readonly title: string;
  /** For STL: the plate the parts are laid out on. */
  readonly plate?: Plate;
}

export function writeMeshFormat(request: MeshFormatRequest): Uint8Array {
  if (request.format === 'glb') return writeGlb(request.parts, { generator: request.generator });
  if (request.format === 'stl') return writeStl(request.plate ? layOut(request.parts, request.plate) : request.parts);
  return writeObj(request.parts, { title: request.title, generator: request.generator });
}

// Files that a program imports, found on disk beside it. The program names a file by its SHA-256, so it is known by what is in it: one
// that got another name is still found, and one that changed is not taken for the old one.

import { readdirSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { OPS, sha256HexBytes } from '@cad/document';

const FORMATS: Readonly<Record<string, string>> = { '.step': 'step', '.stp': 'step', '.stl': 'stl', '.3mf': '3mf', '.dxf': 'dxf', '.svg': 'svg' };
/** What makes a body. A DXF or an SVG makes a sketch. */
const BODIES = ['step', 'stl', '3mf'];

/** Reads a file of this folder by its SHA-256. Nothing is read until a program asks for one, and each file only once. */
export function filesBeside(folder: string): (sha256: string) => Promise<Uint8Array | undefined> {
  let known: Map<string, string> | undefined;
  return async (sha256) => {
    known ??= new Map(
      readdirSync(folder, { withFileTypes: true })
        .filter((f) => f.isFile() && Object.hasOwn(FORMATS, extname(f.name).toLowerCase()))
        .map((f) => [sha256HexBytes(new Uint8Array(readFileSync(join(folder, f.name)))), join(folder, f.name)]),
    );
    const path = known.get(sha256);
    return path === undefined ? undefined : new Uint8Array(readFileSync(path));
  };
}

/** The step that imports this file, ready to put in a program. Null when a file of this kind makes no body. */
export function importLine(path: string): string | null {
  const format = FORMATS[extname(path).toLowerCase()];
  if (format === undefined || !BODIES.includes(format)) return null;
  const bytes = new Uint8Array(readFileSync(path));
  const plain = basename(path, extname(path)).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const name = /^[a-z]/.test(plain) && !OPS.some((o) => o.name === plain) ? plain : `part_${plain}`.replace(/_$/, '');
  return `${name} = import(${JSON.stringify(basename(path))}, format: ${format}, units: mm, sha256: "${sha256HexBytes(bytes)}", bytes: ${bytes.byteLength})`;
}

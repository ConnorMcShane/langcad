import { GEOMETRY_IR_FORMAT, GEOMETRY_IR_VERSION, type CadGeometryProgram } from './types';

function sortedJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('IR cannot contain a non-finite number.');
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (Array.isArray(value)) return '[' + value.map(sortedJson).join(',') + ']';
  if (typeof value !== 'object') throw new Error('IR contains a value that is not JSON-compatible.');
  const record = value as Record<string, unknown>;
  return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + sortedJson(record[key])).join(',') + '}';
}

export function canonicalizeProgram(program: CadGeometryProgram): CadGeometryProgram {
  if (!program || program.format !== GEOMETRY_IR_FORMAT || program.languageVersion !== GEOMETRY_IR_VERSION) {
    throw new Error('Unsupported CAD geometry IR format or version.');
  }
  const nodes = [...program.nodes].sort((a, b) => a.id.localeCompare(b.id));
  const outputs = [...program.outputs].sort((a, b) => a.id.localeCompare(b.id));
  const normalized: CadGeometryProgram = { ...program, nodes, outputs };
  sortedJson(normalized);
  return normalized;
}

export function canonicalJson(program: CadGeometryProgram): string { return sortedJson(canonicalizeProgram(program)); }

export async function programHash(program: CadGeometryProgram): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(program));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

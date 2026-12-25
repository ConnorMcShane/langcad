// The user's own library as one file: to keep a copy, to move it to another browser, or to give parts to someone else. A file may come
// from anyone, so each part is made anew from the fields that are known, with limits, and its shape must have the hash it says it has.
import { METRIC_SETS, PART_LIBRARY, sha256HexBytes, type OwnPart } from '@cad/document';
import { plainName } from './plain-name';

const FORMAT = 'langcad-parts';
const VERSION = 1;
export const LIBRARY_FILE_LIMIT = 200 * 1024 * 1024;

export interface LoadedPart {
  readonly part: OwnPart;
  /** Its shape, a STEP file. */
  readonly shape: Uint8Array;
}

/** `missing` names the parts whose shape is not in this browser any more. */
export async function writeLibrary(parts: readonly OwnPart[], shapeOf: (sha256: string) => Promise<Uint8Array | undefined>): Promise<{ readonly text: string; readonly missing: readonly string[] }> {
  const missing: string[] = [];
  const out: object[] = [];
  for (const { id: _, ...part } of parts) {
    const shape = await shapeOf(part.file.sha256);
    // STEP files are plain text.
    if (shape) out.push({ ...part, step: new TextDecoder().decode(shape) });
    else missing.push(part.label);
  }
  return { text: JSON.stringify({ format: FORMAT, version: VERSION, parts: out }), missing };
}

type Unknown = Readonly<Record<string, unknown>>;
const isObject = (x: unknown): x is Unknown => typeof x === 'object' && x !== null && !Array.isArray(x);
const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 10_000;
const size = (x: unknown): x is number => number(x) && x > 0;
const pair = (x: unknown): x is readonly [number, number] => Array.isArray(x) && x.length === 2 && x.every(number);
const words = (x: unknown, most: number): string => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, most) : '');

function partFrom(x: unknown): LoadedPart | null {
  if (!isObject(x) || typeof x.step !== 'string' || !isObject(x.file)) return null;
  const label = plainName(words(x.label, 80));
  const sits = (['behind', 'into', 'on', 'flat'] as const).find((s) => s === x.sits);
  const solids = Array.isArray(x.solids) ? x.solids.slice(0, 50) : [];
  if (!label || !sits || solids.length === 0 || !solids.every((s) => isObject(s) && number(s.from) && number(s.to) && pair(s.box) && (s.at === undefined || pair(s.at)))) return null;
  const openings = Array.isArray(x.openings) ? x.openings.slice(0, 20) : [];
  if (!openings.every((o) => isObject(o) && (o.at === undefined || pair(o.at)) && (size(o.round) || (pair(o.box) && o.box.every(size))))) return null;
  const screws = isObject(x.screws) && typeof x.screws.size === 'string' && Object.hasOwn(METRIC_SETS, x.screws.size) && Array.isArray(x.screws.at) && x.screws.at.length <= 100 && x.screws.at.every(pair) ? { size: x.screws.size, at: x.screws.at } : null;
  const shape = new TextEncoder().encode(x.step);
  const sha256 = sha256HexBytes(shape);
  if (sha256 !== x.file.sha256) return null;
  const at = (o: Unknown) => (pair(o.at) ? { at: o.at } : {});
  const note = words(x.note, 500);
  return {
    shape,
    part: {
      id: crypto.randomUUID(), label, words: words(x.words, 300), sits, file: { sha256 },
      solids: solids.map((s) => ({ from: s.from, to: s.to, box: s.box, ...at(s) })),
      ...(openings.length > 0 ? { openings: openings.map((o) => (size(o.round) ? { round: o.round, ...at(o) } : { box: o.box, ...at(o) })) } : {}),
      ...(screws ? { screws } : {}),
      ...(note ? { note } : {}),
    } as OwnPart,
  };
}

/** Throws, in words, when it is not a library file. `broken` counts the parts in it that cannot be used. */
export function readLibrary(text: string): { readonly parts: readonly LoadedPart[]; readonly broken: number } {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    file = null;
  }
  if (!isObject(file) || file.format !== FORMAT || !Array.isArray(file.parts)) throw new Error('This is not a file of library parts.');
  if (file.version !== VERSION) throw new Error('This file comes from a newer version of the app.');
  const parts = file.parts.map(partFrom);
  return { parts: parts.filter((p) => p !== null), broken: parts.filter((p) => p === null).length };
}

/** What to add to a library: not what it has already, and nothing under a name that is taken. */
export function newParts(have: readonly OwnPart[], loaded: readonly LoadedPart[]): LoadedPart[] {
  const taken = new Set([...Object.keys(PART_LIBRARY), ...have.map((p) => p.label)]);
  const shapes = new Set(have.map((p) => `${p.label} ${p.file.sha256}`));
  const out: LoadedPart[] = [];
  for (const { part, shape } of loaded) {
    if (shapes.has(`${part.label} ${part.file.sha256}`)) continue;
    let label = part.label;
    for (let k = 2; taken.has(label); k++) label = `${part.label} (${k})`;
    taken.add(label);
    shapes.add(`${part.label} ${part.file.sha256}`);
    out.push({ part: { ...part, label }, shape });
  }
  return out;
}

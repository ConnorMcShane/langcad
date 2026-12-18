// Reads the drawing of an ASCII DXF file into sketch curves (P8-05). Pure: text in, curves and a report out.
//
// What is read, from the ENTITIES section only: LINE, CIRCLE, ARC, LWPOLYLINE and POLYLINE (with its VERTEX records).
// A polyline's bulge (its arc segments) becomes a sketch arc. A closed polyline gets its closing segment.
//
// Units come from the header's $INSUNITS: inches (1), millimetres (4), centimetres (5) and metres (6). A file with no
// units, or unitless (0), is taken as millimetres, and the result says so. Any other declared unit is refused in words,
// because the sketch stores only those four units.
//
// What is not read, and is reported as skipped: spline, ellipse, text, block references, hatches, dimensions, and so
// on. Entities that lie on a plane other than the XY plane are skipped, because they are not part of this sketch. A Z
// value is ignored, and the result says so. Binary DXF is refused.

import type { Curve2D, Pt } from './curves';

export type DxfUnits = 'mm' | 'cm' | 'm' | 'in';

export interface DxfReading {
  /** The curves, in sketch millimetres. */
  readonly curves: readonly Curve2D[];
  /** The units the file declares, or millimetres when it declares none. */
  readonly units: DxfUnits;
  /** False when the file declares no units (or unitless), so millimetres were assumed. */
  readonly unitsDeclared: boolean;
  /** Entities that are not read, counted by kind, in plain words. */
  readonly skipped: ReadonlyMap<string, number>;
  /** Plain sentences about how the file was read. */
  readonly notes: readonly string[];
}

export class DxfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DxfError';
  }
}

interface Pair {
  readonly code: number;
  readonly value: string;
}

interface RawRecord {
  readonly type: string;
  readonly pairs: readonly Pair[];
}

/** $INSUNITS codes the sketch can hold, as the unit and its size in millimetres. */
const UNITS_BY_CODE: Readonly<Record<number, { units: DxfUnits; mm: number }>> = {
  1: { units: 'in', mm: 25.4 },
  4: { units: 'mm', mm: 1 },
  5: { units: 'cm', mm: 10 },
  6: { units: 'm', mm: 1000 },
};

/** The names of the $INSUNITS codes this build refuses, for the message. */
const REFUSED_UNIT_NAMES: Readonly<Record<number, string>> = {
  2: 'feet',
  3: 'miles',
  7: 'kilometres',
  8: 'microinches',
  9: 'mils',
  10: 'yards',
  11: 'angstroms',
  12: 'nanometres',
  13: 'micrometres',
  14: 'decimetres',
  15: 'decametres',
  16: 'hectometres',
  17: 'gigametres',
  18: 'astronomical units',
  19: 'light years',
  20: 'parsecs',
};

const SKIPPED_NAMES: Readonly<Record<string, string>> = {
  SPLINE: 'spline',
  ELLIPSE: 'ellipse',
  TEXT: 'text',
  MTEXT: 'text',
  INSERT: 'block reference',
  HATCH: 'hatch',
  DIMENSION: 'dimension',
  POINT: 'point',
  SOLID: 'filled face',
  '3DFACE': 'filled face',
  TRACE: 'filled face',
  IMAGE: 'image',
  LEADER: 'leader',
  VIEWPORT: 'viewport',
  RAY: 'ray',
  XLINE: 'construction line',
};

/** The pairs of the file: a group code and its value, in order. */
function pairsOf(text: string): Pair[] {
  if (text.startsWith('AutoCAD Binary DXF')) throw new DxfError('This is a binary DXF file, which is not read. Save it as an ASCII DXF and import it again.');
  const lines = text.split(/\r\n|\r|\n/);
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
  if (lines.length % 2 !== 0) throw new DxfError('The DXF file ends with a group code that has no value.');
  const out: Pair[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const codeText = lines[i]!.trim();
    if (!/^-?\d+$/.test(codeText)) throw new DxfError(`The DXF file is not read: line ${i + 1} should be a group code, but it is "${codeText.slice(0, 20)}".`);
    out.push({ code: Number(codeText), value: lines[i + 1]!.trim() });
  }
  return out;
}

/** Splits the pairs into records, each starting at a group code 0 (the entity or section name). */
function recordsOf(pairs: readonly Pair[]): RawRecord[] {
  const out: RawRecord[] = [];
  let current: { type: string; pairs: Pair[] } | null = null;
  for (const p of pairs) {
    if (p.code === 0) {
      current = { type: p.value.toUpperCase(), pairs: [] };
      out.push(current);
    } else if (current !== null) {
      current.pairs.push(p);
    }
  }
  return out;
}

function values(pairs: readonly Pair[], code: number): string[] {
  return pairs.filter((p) => p.code === code).map((p) => p.value);
}

function numberOf(pairs: readonly Pair[], code: number): number | undefined {
  const v = values(pairs, code)[0];
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** The first point of the entity with these group codes (x, y), or undefined when either is missing. */
function pointOf(pairs: readonly Pair[], xCode: number, yCode: number): Pt | undefined {
  const x = numberOf(pairs, xCode);
  const y = numberOf(pairs, yCode);
  return x === undefined || y === undefined ? undefined : [x, y];
}

/** True when the entity sits on the XY plane with its normal up (or has no normal, which means the same). */
function onXyPlane(pairs: readonly Pair[]): boolean {
  const nx = numberOf(pairs, 210) ?? 0;
  const ny = numberOf(pairs, 220) ?? 0;
  const nz = numberOf(pairs, 230) ?? 1;
  return nx === 0 && ny === 0 && nz === 1;
}

/** True when a Z value on the entity is not zero (it is ignored, and the result says so). */
function hasZ(pairs: readonly Pair[]): boolean {
  return pairs.some((p) => (p.code === 30 || p.code === 31) && Number(p.value) !== 0 && Number.isFinite(Number(p.value)));
}

/**
 * The arc of one polyline segment with a bulge (the tangent of a quarter of its included angle). A positive bulge runs
 * counter-clockwise from p1 to p2; the result is the same arc written counter-clockwise from its start to its end, in the
 * units of the input.
 */
function bulgeArc(p1: Pt, p2: Pt, bulge: number): { center: Pt; radius: number; start: Pt; end: Pt } {
  const c = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const beta = Math.abs(bulge);
  const [start, end] = bulge > 0 ? [p1, p2] : [p2, p1];
  const s = (beta * c) / 2; // the sagitta: the distance from the chord to the arc's middle
  const mid: Pt = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
  // The left normal of start -> end. The centre lies on it, at a signed distance from the chord's midpoint.
  const nx = -(end[1] - start[1]) / c;
  const ny = (end[0] - start[0]) / c;
  const d = (c * c / 4 - s * s) / (2 * s);
  const center: Pt = [mid[0] + nx * d, mid[1] + ny * d];
  const radius = Math.hypot(start[0] - center[0], start[1] - center[1]);
  return { center, radius, start, end };
}

/** Reads an ASCII DXF file's text into curves. Throws DxfError when the file is not read at all. */
export function readDxf(text: string): DxfReading {
  const records = recordsOf(pairsOf(text));
  if (records.length === 0 || records[0]!.type !== 'SECTION') throw new DxfError('The file is not a DXF drawing: it has no section.');

  // The header: the units, from $INSUNITS.
  let insUnits: number | undefined;
  let section: string | null = null;
  const entities: RawRecord[] = [];
  for (let k = 0; k < records.length; k++) {
    const rec = records[k]!;
    if (rec.type === 'SECTION') {
      section = values(rec.pairs, 2)[0]?.toUpperCase() ?? null;
      if (section === 'HEADER') {
        const at = rec.pairs.findIndex((p) => p.code === 9 && p.value.toUpperCase() === '$INSUNITS');
        if (at >= 0) {
          const next = rec.pairs.slice(at + 1).find((p) => p.code === 70);
          if (next) insUnits = Number(next.value);
        }
      }
    } else if (rec.type === 'ENDSEC') {
      section = null;
    } else if (section === 'ENTITIES') {
      entities.push(rec);
    }
  }

  let units: DxfUnits = 'mm';
  let unitsDeclared = false;
  let factor = 1;
  const notes: string[] = [];
  if (insUnits !== undefined && insUnits !== 0) {
    const known = UNITS_BY_CODE[insUnits];
    if (!known) {
      const name = REFUSED_UNIT_NAMES[insUnits] ?? `code ${insUnits}`;
      throw new DxfError(`The DXF file declares its units as ${name}. This build reads millimetres, centimetres, metres and inches. Save the file in one of those and import it again.`);
    }
    units = known.units;
    unitsDeclared = true;
    factor = known.mm;
    notes.push(`The DXF file declares its units as ${UNIT_WORDS[units]}, so its coordinates were read as ${UNIT_WORDS[units]} and converted to millimetres.`);
  } else {
    notes.push('The DXF file does not declare its units, so its coordinates are taken as millimetres.');
  }

  const curves: Curve2D[] = [];
  const skipped = new Map<string, number>();
  const skip = (what: string): void => {
    skipped.set(what, (skipped.get(what) ?? 0) + 1);
  };
  let zIgnored = 0;
  const scaled = (p: Pt): Pt => [p[0] * factor, p[1] * factor];
  const addLine = (a: Pt, b: Pt): void => {
    curves.push({ kind: 'line', a: scaled(a), b: scaled(b) });
  };
  const addSegment = (a: Pt, b: Pt, bulge: number): void => {
    if (bulge === 0 || !Number.isFinite(bulge) || Math.abs(bulge) < 1e-12) {
      addLine(a, b);
      return;
    }
    if (a[0] === b[0] && a[1] === b[1]) return;
    const arc = bulgeArc(a, b, bulge);
    curves.push({ kind: 'arc', center: scaled(arc.center), radius: arc.radius * factor, start: scaled(arc.start), end: scaled(arc.end) });
  };

  for (let k = 0; k < entities.length; k++) {
    const e = entities[k]!;
    const pairs = e.pairs;
    if (e.type === 'SEQEND' || e.type === 'VERTEX') continue;
    if (!onXyPlane(pairs)) {
      skip('entity on a plane other than the XY plane');
      continue;
    }
    if (hasZ(pairs)) zIgnored++;
    switch (e.type) {
      case 'LINE': {
        const a = pointOf(pairs, 10, 20);
        const b = pointOf(pairs, 11, 21);
        if (!a || !b) skip('line with missing coordinates');
        else addLine(a, b);
        break;
      }
      case 'CIRCLE': {
        const c = pointOf(pairs, 10, 20);
        const r = numberOf(pairs, 40);
        if (!c || r === undefined) skip('circle with missing coordinates');
        else if (r > 0) curves.push({ kind: 'circle', center: scaled(c), radius: r * factor });
        break;
      }
      case 'ARC': {
        const c = pointOf(pairs, 10, 20);
        const r = numberOf(pairs, 40);
        const a0 = numberOf(pairs, 50);
        const a1 = numberOf(pairs, 51);
        if (!c || r === undefined || a0 === undefined || a1 === undefined) {
          skip('arc with missing coordinates');
          break;
        }
        if (!(r > 0)) break;
        const t0 = (a0 * Math.PI) / 180;
        const sweep = (((a1 - a0) % 360) + 360) % 360;
        if (sweep === 0) {
          curves.push({ kind: 'circle', center: scaled(c), radius: r * factor });
          break;
        }
        const t1 = t0 + (sweep * Math.PI) / 180;
        const start: Pt = [c[0] + r * Math.cos(t0), c[1] + r * Math.sin(t0)];
        const end: Pt = [c[0] + r * Math.cos(t1), c[1] + r * Math.sin(t1)];
        curves.push({ kind: 'arc', center: scaled(c), radius: r * factor, start: scaled(start), end: scaled(end) });
        break;
      }
      case 'LWPOLYLINE': {
        const flags = numberOf(pairs, 70) ?? 0;
        const vertices = lightweightVertices(pairs);
        polylineSegments(vertices, (flags & 1) === 1, addSegment);
        break;
      }
      case 'POLYLINE': {
        const flags = numberOf(pairs, 70) ?? 0;
        // The VERTEX records follow, and a SEQEND ends them. Anything else after them is a new entity.
        const vertexRecords: RawRecord[] = [];
        while (k + 1 < entities.length && entities[k + 1]!.type === 'VERTEX') {
          k++;
          vertexRecords.push(entities[k]!);
        }
        if (k + 1 < entities.length && entities[k + 1]!.type === 'SEQEND') k++;
        if ((flags & 16) !== 0 || (flags & 64) !== 0) {
          skip('polyface or polygon mesh');
          break;
        }
        if ((flags & 8) !== 0) {
          skip('three-dimensional polyline');
          break;
        }
        if ((flags & 4) !== 0) {
          skip('smoothed (spline-fit) polyline');
          break;
        }
        const vertices: Vertex[] = [];
        for (const v of vertexRecords) {
          const p = pointOf(v.pairs, 10, 20);
          if (!p) continue;
          vertices.push({ p, bulge: numberOf(v.pairs, 42) ?? 0 });
        }
        polylineSegments(vertices, (flags & 1) === 1, addSegment);
        break;
      }
      default: {
        skip(SKIPPED_NAMES[e.type] ?? e.type.toLowerCase());
      }
    }
  }

  if (zIgnored > 0) notes.push(`${zIgnored} entit${zIgnored === 1 ? 'y has' : 'ies have'} a Z value, which was ignored: the sketch is flat.`);
  return { curves, units, unitsDeclared, skipped, notes };
}

interface Vertex {
  readonly p: Pt;
  readonly bulge: number;
}

const UNIT_WORDS: Readonly<Record<DxfUnits, string>> = { mm: 'millimetres', cm: 'centimetres', m: 'metres', in: 'inches' };

/** The vertices of a lightweight polyline: 10 and 20 start a vertex, 42 is its bulge. */
function lightweightVertices(pairs: readonly Pair[]): Vertex[] {
  const out: { x?: number; y?: number; bulge: number }[] = [];
  for (const p of pairs) {
    if (p.code === 10) out.push({ x: Number(p.value), bulge: 0 });
    else if (p.code === 20 && out.length > 0) out[out.length - 1]!.y = Number(p.value);
    else if (p.code === 42 && out.length > 0) out[out.length - 1]!.bulge = Number(p.value);
  }
  const vertices: Vertex[] = [];
  for (const v of out) {
    if (v.x !== undefined && v.y !== undefined && Number.isFinite(v.x) && Number.isFinite(v.y)) vertices.push({ p: [v.x, v.y], bulge: v.bulge });
  }
  return vertices;
}

/** The segments of a polyline: each vertex to the next, with the first vertex's bulge; a closed one ends at its first vertex. */
function polylineSegments(vertices: readonly Vertex[], closed: boolean, add: (a: Pt, b: Pt, bulge: number) => void): void {
  for (let i = 0; i + 1 < vertices.length; i++) add(vertices[i]!.p, vertices[i + 1]!.p, vertices[i]!.bulge);
  if (closed && vertices.length > 1) {
    const last = vertices[vertices.length - 1]!;
    add(last.p, vertices[0]!.p, last.bulge);
  }
}

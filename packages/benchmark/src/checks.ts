// The checks a task is made of (ADR-020). Each one is a question with a yes or no answer that is worked out from the program text, the
// build report or the solid itself. No model and no picture takes part, so the same program always gets the same marks.
//
// Places are written in the coordinates of the reference part. Both parts are measured from their own lowest corner, so a model may
// put its origin where it likes.

import { parseProgram, type Statement } from '@cad/document';
import type { BodyFacts3D, Built } from '@cad/engine';
import { overlap, type Solid, type V3 } from './solid';
import type { CheckGroup, CheckResult } from './types';

/** A program with its build and its measured solid. */
export interface Part {
  readonly source: string;
  readonly built: Built;
  readonly solid: Solid | null;
  readonly bodies: readonly BodyFacts3D[];
}

export interface CheckContext {
  readonly part: Part;
  readonly reference: Part;
  readonly start: Part | null;
  /** The overlap of the part with the reference, worked out once. */
  readonly overlap: number;
  readonly build: (source: string) => Promise<Part>;
}

type Verdict = Pick<CheckResult, 'pass' | 'expected' | 'actual'>;

export interface Check {
  readonly id: string;
  readonly group: CheckGroup;
  readonly label: string;
  readonly weight: number;
  readonly run: (c: CheckContext) => Verdict | Promise<Verdict>;
}

type Axis = 'X' | 'Y' | 'Z';
const AXES: readonly Axis[] = ['X', 'Y', 'Z'];
const n = (x: number, digits = 2): string => String(Number(x.toFixed(digits)) + 0);
const spot = (p: readonly number[]): string => `(${p.map((x) => n(x)).join(', ')})`;

/** Lengths this close are the same (mm). */
const NEAR = 0.1;
/** Shapes that overlap this far are the same: what is left is the roundness of the meshes. */
export const SAME_SHAPE = 0.985;

const minOf = (p: Part): V3 => [0, 1, 2].map((k) => Math.min(...p.bodies.map((b) => b.min[k]!))) as unknown as V3;
const sizeOf = (p: Part): V3 => [0, 1, 2].map((k) => Math.max(...p.bodies.map((b) => b.max[k]!)) - Math.min(...p.bodies.map((b) => b.min[k]!))) as unknown as V3;

export function oneSolid(): Check {
  return {
    id: 'solid',
    group: 'valid',
    label: 'One body, and one closed solid',
    weight: 1,
    run: ({ part }) => {
      const solids = part.bodies.reduce((s, b) => s + (b.solids ?? 1), 0);
      return { pass: part.bodies.length === 1 && solids === 1, expected: '1 body, 1 solid', actual: `${part.bodies.length} bod${part.bodies.length === 1 ? 'y' : 'ies'}, ${solids} solid${solids === 1 ? '' : 's'}` };
    },
  };
}

export function boxSize(): Check {
  return {
    id: 'size',
    group: 'size',
    label: 'Overall size',
    weight: 2,
    run: ({ part, reference }) => {
      const want = sizeOf(reference);
      const got = sizeOf(part);
      return { pass: want.every((w, k) => Math.abs(w - got[k]!) <= NEAR), expected: `${want.map((x) => n(x)).join(' x ')} mm`, actual: `${got.map((x) => n(x)).join(' x ')} mm` };
    },
  };
}

export function volume(): Check {
  return {
    id: 'volume',
    group: 'shape',
    label: 'Volume within 1%',
    weight: 1,
    run: ({ part, reference }) => {
      const v = (p: Part): number => p.bodies.reduce((s, b) => s + (b.volume ?? 0), 0) / 1000;
      return { pass: Math.abs(v(part) / v(reference) - 1) <= 0.01, expected: `${n(v(reference))} cm3`, actual: `${n(v(part))} cm3` };
    },
  };
}

export function sameShape(): Check {
  return {
    id: 'shape',
    group: 'shape',
    label: 'Same shape as the reference',
    weight: 3,
    run: (c) => ({ pass: c.overlap >= SAME_SHAPE, expected: `at least ${n(SAME_SHAPE * 100, 1)}% shared`, actual: `${n(c.overlap * 100, 1)}% shared` }),
  };
}

interface Round {
  readonly diameter: number;
  readonly along: Axis;
  readonly at: V3;
  readonly kind: 'hole' | 'boss';
}

/** Whole round holes and bosses. A rounded corner is a round face too, but it does not go all the way round. */
export function rounds(p: Part): Round[] {
  const solid = p.solid;
  if (!solid) return [];
  const out: Round[] = [];
  for (const b of p.bodies) {
    for (const g of b.round) {
      const k = AXES.indexOf(g.along as Axis);
      if (k < 0) continue;
      const [u, v] = [0, 1, 2].filter((x) => x !== k) as [number, number];
      for (const at of g.at) {
        const around = (r: number): number => {
          let hits = 0;
          for (let i = 0; i < 16; i++) {
            const q = [...at] as [number, number, number];
            q[u] = q[u]! + r * Math.cos(((i + 0.3) * Math.PI) / 8);
            q[v] = q[v]! + r * Math.sin(((i + 0.3) * Math.PI) / 8);
            if (solid.has(q)) hits++;
          }
          return hits / 16;
        };
        const inside = around(g.diameter / 2 - 0.2);
        const outside = around(g.diameter / 2 + 0.2);
        if (inside <= 0.1 && outside >= 0.7) out.push({ diameter: g.diameter, along: g.along as Axis, at, kind: 'hole' });
        else if (inside >= 0.9 && outside <= 0.3) out.push({ diameter: g.diameter, along: g.along as Axis, at, kind: 'boss' });
      }
    }
  }
  return out;
}

/** Round holes (or bosses) of one size and direction: as many as asked, each in its place. `at` leaves out the drilling direction. */
export function round(id: string, label: string, want: { readonly diameter: number; readonly along: Axis; readonly at: readonly (readonly [number, number])[]; readonly kind?: 'hole' | 'boss'; readonly weight?: number; /** Where along the drilling direction it must be, for a hole that belongs in one wall. */ readonly within?: readonly [number, number] }): Check {
  const kind = want.kind ?? 'hole';
  const k = AXES.indexOf(want.along);
  const [u, v] = [0, 1, 2].filter((x) => x !== k) as [number, number];
  return {
    id,
    group: 'holes',
    label,
    weight: want.weight ?? 2,
    run: ({ part, reference }) => {
      const m = minOf(part);
      const o = minOf(reference);
      const found = new Map<string, readonly [number, number]>();
      for (const r of rounds(part)) {
        if (r.kind !== kind || r.along !== want.along || Math.abs(r.diameter - want.diameter) > 0.05) continue;
        const depth = r.at[k]! - m[k]! + o[k]!;
        if (want.within && (depth < want.within[0] || depth > want.within[1])) continue;
        const at = [r.at[u]! - m[u]! + o[u]!, r.at[v]! - m[v]! + o[v]!] as const;
        found.set(at.map((x) => n(x, 1)).join(), at);
      }
      const got = [...found.values()];
      const placed = want.at.filter((w) => got.some((g) => Math.hypot(g[0] - w[0], g[1] - w[1]) <= NEAR));
      const others = rounds(part).filter((r) => r.kind === kind && r.along === want.along).map((r) => n(r.diameter));
      return {
        pass: got.length === want.at.length && placed.length === want.at.length,
        expected: `${want.at.length} of ${n(want.diameter)} mm along ${want.along} at ${want.at.map(spot).join(' ')}${want.within ? `, between ${AXES[k]} ${n(want.within[0])} and ${n(want.within[1])}` : ''}`,
        actual: got.length === 0 ? `none of ${n(want.diameter)} mm${want.within ? ' there' : ''}${others.length > 0 ? `; there are ${[...new Set(others)].join(', ')} mm` : ''}` : `${got.length} at ${got.slice(0, 8).map(spot).join(' ')}, ${placed.length} in place`,
      };
    },
  };
}

/** Points that must have material, and points that must be free. For depths, walls, slots and pockets. */
export function probe(id: string, label: string, want: { readonly solid?: readonly V3[]; readonly free?: readonly V3[]; readonly group?: CheckGroup; readonly weight?: number }): Check {
  return {
    id,
    group: want.group ?? 'shape',
    label,
    weight: want.weight ?? 1,
    run: ({ part, reference }) => {
      const m = minOf(part);
      const o = minOf(reference);
      const at = (p: V3): V3 => p.map((x, k) => x - o[k]! + m[k]!) as unknown as V3;
      const wrong = [...(want.solid ?? []).filter((p) => !part.solid?.has(at(p))).map((p) => `no material at ${spot(p)}`), ...(want.free ?? []).filter((p) => part.solid?.has(at(p))).map((p) => `material at ${spot(p)}`)];
      return { pass: part.solid !== null && wrong.length === 0, expected: [want.solid?.length ? `material at ${want.solid.map(spot).join(' ')}` : '', want.free?.length ? `free at ${want.free.map(spot).join(' ')}` : ''].filter(Boolean).join('; '), actual: wrong.length === 0 ? 'as expected' : wrong.slice(0, 4).join('; ') };
    },
  };
}

// ---- The program ----

const bare = (code: string): string => code.replace(/#[^\n]*/g, '');
const squeeze = (code: string): string => bare(code).replace(/\s+/g, '');
const calls = (source: string, name: string): number => [...bare(source).matchAll(new RegExp(`(?<![\\w.])${name}\\(`, 'g'))].length;
const textOf = (source: string, s: Statement): string => source.slice(s.span.start, s.span.end);
const named = (source: string): Map<string, Statement> => new Map(parseProgram(source).statements.flatMap((s) => (s.name ? [[s.name.name, s] as const] : [])));

/** The feature history has these steps, at least one of each group. */
export function uses(id: string, label: string, names: readonly string[], atLeast = 1, weight = 1): Check {
  return {
    id,
    group: 'structure',
    label,
    weight,
    run: ({ part }) => {
      const count = names.reduce((s, x) => s + calls(part.source, x), 0);
      return { pass: count >= atLeast, expected: `${atLeast} or more of ${names.join(', ')}`, actual: String(count) };
    },
  };
}

export function fullyHeld(): Check {
  return {
    id: 'held',
    group: 'structure',
    label: 'Every sketch is fully held by its sizes',
    weight: 1,
    run: ({ part }) => {
      const loose = part.built.report.diagnostics.filter((d) => d.code === 'LOOSE_SKETCH');
      return { pass: loose.length === 0, expected: 'no loose sketches', actual: loose.length === 0 ? 'no loose sketches' : loose.map((d) => d.message).join('; ') };
    },
  };
}

/** The params that were asked for, with their values. */
export function params(want: Readonly<Record<string, number>>, weight = 1): Check {
  return {
    id: 'params',
    group: 'structure',
    label: `Has the params ${Object.keys(want).join(', ')}`,
    weight,
    run: ({ part }) => {
      const doc = part.built.compiled.document;
      const wrong = Object.entries(want).flatMap(([name, value]) => {
        const p = doc.parameters.find((x) => x.name === name);
        if (!p) return [`no ${name}`];
        const s = named(part.source).get(name);
        const got = s ? Number(/^\s*(-?[\d.]+)\s*(mm|deg)?\s*$/.exec(part.source.slice(s.value.span.start, s.value.span.end))?.[1] ?? NaN) : NaN;
        return Number.isNaN(got) || Math.abs(got - value) < 1e-6 ? [] : [`${name} is ${n(got)}`];
      });
      return { pass: wrong.length === 0, expected: Object.entries(want).map(([k, v]) => `${k} = ${n(v)}`).join(', '), actual: wrong.length === 0 ? 'all there' : wrong.join(', ') };
    },
  };
}

/** The program with other values for some params, or the name of one it does not have. */
export function withParams(source: string, values: Readonly<Record<string, string>>): { readonly source: string } | { readonly missing: string } {
  const all = named(source);
  const edits: { readonly from: number; readonly to: number; readonly text: string }[] = [];
  for (const [name, text] of Object.entries(values)) {
    const s = all.get(name);
    if (!s || s.kind !== 'param') return { missing: name };
    edits.push({ from: s.value.span.start, to: s.value.span.end, text });
  }
  edits.sort((a, b) => b.from - a.from);
  return { source: edits.reduce((t, e) => t.slice(0, e.from) + e.text + t.slice(e.to), source) };
}

/** Changes params in both parts and compares them again. It finds sizes that were typed in where they should follow. */
export function follows(id: string, label: string, values: Readonly<Record<string, string>>, weight = 2): Check {
  return {
    id,
    group: 'parametric',
    label,
    weight,
    run: async ({ part, reference, build }) => {
      const asked = Object.entries(values).map(([k, v]) => `${k} = ${v}`).join(', ');
      const other = withParams(reference.source, values);
      const mine = withParams(part.source, values);
      if ('missing' in other) throw new Error(`the reference has no param ${other.missing}`);
      const expected = `with ${asked}: the same shape as the reference`;
      if ('missing' in mine) return { pass: false, expected, actual: `there is no param ${mine.missing}` };
      const [a, b] = [await build(mine.source), await build(other.source)];
      if (!b.built.report.ok || !b.solid) throw new Error(`the reference does not build with ${asked}`);
      if (!a.built.report.ok || !a.solid) return { pass: false, expected, actual: `it no longer builds: ${a.built.report.diagnostics.find((d) => d.severity === 'error')?.message ?? 'no body'}` };
      const o = overlap(a.solid, b.solid);
      const same = sizeOf(a).every((x, k) => Math.abs(x - sizeOf(b)[k]!) <= NEAR);
      const [va, vb] = [a, b].map((p) => p.bodies.reduce((t, x) => t + (x.volume ?? 0), 0)) as [number, number];
      return { pass: o >= SAME_SHAPE && same && Math.abs(va / vb - 1) <= 0.003, expected, actual: `${n(o * 100, 1)}% shared, volume ${n(va / 1000)} cm3 (reference ${n(vb / 1000)} cm3), ${sizeOf(a).map((x) => n(x)).join(' x ')} mm (reference ${sizeOf(b).map((x) => n(x)).join(' x ')} mm)` };
    },
  };
}

/** For an edit: every step and param that the request does not touch is still there, word for word. */
export function keepsRest(mayChange: readonly string[], weight = 3): Check {
  return {
    id: 'kept',
    group: 'preserved',
    label: 'Steps and params that were not asked about are unchanged',
    weight,
    run: ({ part, start }) => {
      if (!start) throw new Error('keepsRest needs a start program');
      const now = named(part.source);
      const before = [...named(start.source)].filter(([name]) => !mayChange.includes(name));
      const wrong = before.flatMap(([name, s]) => {
        const t = now.get(name);
        return !t ? [`${name} is gone`] : squeeze(textOf(part.source, t)) !== squeeze(textOf(start.source, s)) ? [`${name} changed`] : [];
      });
      return { pass: wrong.length === 0, expected: `${before.length} steps and params as they were`, actual: wrong.length === 0 ? 'all as they were' : wrong.join(', ') };
    },
  };
}

/** For an edit: a step that must go is gone. */
export function removed(id: string, label: string, name: string, step: string): Check {
  return {
    id,
    group: 'structure',
    label,
    weight: 1,
    run: ({ part }) => {
      const count = calls(part.source, step);
      const there = named(part.source).has(name) && count > 0;
      return { pass: !there && count === 0, expected: `no ${step} step`, actual: count === 0 ? 'gone' : `${count} still there` };
    },
  };
}

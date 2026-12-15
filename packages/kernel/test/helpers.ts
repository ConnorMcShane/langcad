/** Shared test helpers. Every test runs the real kernel (occt-wasm 5.27.0) in Node. */
import { KernelSession } from '../src/session.js';
import type { Vec3, PlanarProfile } from '../src/types.js';
import type { HistoryMapping, KernelResult, OutSubshape, ShapeToken } from '../src/contract.js';
import { expect } from 'vitest';

export async function session(): Promise<KernelSession> {
  return KernelSession.create();
}

/** A closed rectangle in the XY plane, with its corner at (x0, y0). */
export function rectProfile(x0: number, y0: number, w: number, h: number): PlanarProfile {
  return {
    frame: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
    outer: {
      kind: 'path',
      start: [x0, y0],
      segments: [
        { kind: 'line', to: [x0 + w, y0] },
        { kind: 'line', to: [x0 + w, y0 + h] },
        { kind: 'line', to: [x0, y0 + h] },
        { kind: 'line', to: [x0, y0] },
      ],
    },
  };
}

export function close(actual: number, expected: number, relTol = 1e-6, absTol = 1e-6): void {
  const tol = Math.max(absTol, Math.abs(expected) * relTol);
  expect(Math.abs(actual - expected), `expected ${expected}, got ${actual}`).toBeLessThanOrEqual(tol);
}

export function sameVec(a: Vec3, b: Vec3, tol = 1e-6): void {
  for (let i = 0; i < 3; i++) close(a[i]!, b[i]!, 0, tol);
}

type Relation = 'same' | 'modified' | 'generated' | 'deleted';

/** Geometry of a sub-shape, from its fingerprint: class, centroid and area (face) or length (edge). */
function geometryOf(x: OutSubshape, kind: 'face' | 'edge'): { geom: string; centroid: readonly number[]; size: number } {
  return {
    geom: x.fingerprint.geom,
    centroid: x.fingerprint.centroid,
    size: (kind === 'face' ? x.fingerprint.area : x.fingerprint.length) ?? Number.NaN,
  };
}

function sameGeometry(a: { geom: string; centroid: readonly number[]; size: number }, b: { geom: string; centroid: readonly number[]; size: number }): boolean {
  return (
    a.geom === b.geom &&
    a.centroid.every((c, i) => Math.abs(c - b.centroid[i]!) < 1e-6) &&
    Math.abs(a.size - b.size) <= 1e-6 * Math.max(1, Math.abs(a.size))
  );
}

/** The relations each input sub-shape carries, keyed by `input:kind:index`. */
export function relationsByInput(history: readonly HistoryMapping[]): Map<string, Set<Relation>> {
  const out = new Map<string, Set<Relation>>();
  for (const m of history) {
    const k = `${m.from.input}:${m.from.kind}:${m.from.index}`;
    if (!out.has(k)) out.set(k, new Set());
    out.get(k)!.add(m.relation);
  }
  return out;
}

/**
 * Checks one operation's history against the geometry it describes. `inputs` are the input tokens in order.
 *  - Completeness: every input face and edge has at least one relation.
 *  - No contradictions: an input is never `deleted` together with `same` or `modified`.
 *  - `same`: the target is the same geometry (class, centroid, area or length) as the input.
 *  - `modified`: the target has the input's geometry class (a trimmed plane is still a plane).
 *  - `deleted`: no result sub-shape of that kind has the input's geometry, so the input is really gone.
 *  - `generated` and `modified`: every target index is a real result sub-shape.
 */
export function verifyHistory(s: KernelSession, result: KernelResult, inputs: readonly ShapeToken[], label: string): void {
  const inDesc = inputs.map((t) => s.describe(t));
  const at = (list: OutSubshape[], index: number, what: string): OutSubshape => {
    const hit = list.find((x) => x.index === index);
    if (!hit) throw new Error(`${label}: no ${what} ${index} in the result`);
    return hit;
  };
  const relations = relationsByInput(result.history);
  inDesc.forEach((d, i) => {
    for (const f of d.faces) expect(relations.get(`${i}:face:${f.index}`), `${label}: input ${i} face ${f.index} has no relation`).toBeDefined();
    for (const e of d.edges) expect(relations.get(`${i}:edge:${e.index}`), `${label}: input ${i} edge ${e.index} has no relation`).toBeDefined();
  });
  for (const [k, rels] of relations) {
    const contradicted = rels.has('deleted') && (rels.has('same') || rels.has('modified'));
    expect(contradicted, `${label}: ${k} is deleted and also ${[...rels].join(', ')}`).toBe(false);
  }
  for (const m of result.history) {
    const kind = m.from.kind as 'face' | 'edge';
    const input = geometryOf(at(inDesc[m.from.input]![kind === 'face' ? 'faces' : 'edges'], m.from.index, `input ${kind}`), kind);
    const resultOf = (k: 'face' | 'edge') => (k === 'face' ? result.faces : result.edges);
    for (const to of m.to) {
      if (to.kind !== 'face' && to.kind !== 'edge') continue;
      const target = at(resultOf(to.kind), to.index, `${to.kind}`);
      const tg = geometryOf(target, to.kind);
      if (m.relation === 'same') {
        expect(sameGeometry(input, tg), `${label}: ${kind} ${m.from.index} same as ${to.kind} ${to.index} but geometry differs`).toBe(true);
      } else if (m.relation === 'modified') {
        expect(tg.geom, `${label}: ${kind} ${m.from.index} modified to ${to.kind} ${to.index} changes class`).toBe(input.geom);
      }
    }
    if (m.relation === 'deleted') {
      const stillThere = resultOf(kind).find((x) => sameGeometry(input, geometryOf(x, kind)));
      expect(stillThere, `${label}: ${kind} ${m.from.index} is deleted but result ${kind} ${stillThere?.index} has its geometry`).toBeUndefined();
    }
  }
}

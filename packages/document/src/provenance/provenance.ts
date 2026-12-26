// Topology references: provenance keys carried through kernel history, a geometric fingerprint
// fallback, and a resolver with explicit states. Nothing here picks between tied candidates.
//
// Key rules (built from document ids and creation labels, never from kernel indices):
//   a new face created by feature F with label L          ->  "F/L"             e.g. "f2/lat:e3", "f2/cap:top"
//   a face generated from an input edge or face with key K ->  "F/gen:(K)", or "F/gen@<sha256 prefix>" when long
//   a modified or same sub-shape keeps its input's key     (identity carries through history)
//   a split of key K into n pieces                         ->  "K~0" ... "K~(n-1)", ordered by centroid
//   a merge of keys K1..Kn into one face                   ->  primary = smallest key; others become aliases
//   an edge                                                 ->  sorted "faceKeyA&faceKeyB" of its two faces

import { sha256Hex } from '../core/sha256';
import { edgeKeyFromFaces, facesOfEdgeKey, type Fingerprint, type TopoRef, type TopoSelect, type TopoType } from '@cad/language';
import type { HistoryMapping, KernelResult } from '../contracts/kernel';

export const SPLIT_SEPARATOR = '~';
const LONG_KEY = 120;

export interface TrackedSubshape {
  readonly kind: TopoType;
  readonly index: number;
  readonly key: string;
  readonly fingerprint: Fingerprint;
  /** The feature that created this sub-shape (the first feature in its history). */
  readonly createdBy: string;
}

export interface TrackedShape {
  readonly items: readonly TrackedSubshape[];
  /** Alias key to output face index, created by merges. */
  readonly aliases: ReadonlyMap<string, number>;
}

export type ResolveResult =
  | { readonly state: 'resolved'; readonly targets: readonly number[]; readonly method: 'key' | 'alias' | 'family' | 'fingerprint'; readonly score?: number }
  | { readonly state: 'ambiguous'; readonly candidates: readonly number[]; readonly reason: 'split' | 'fingerprint-tie' }
  | { readonly state: 'lost'; readonly reason: 'no-key' | 'no-fingerprint-match' };

export interface ResolveOptions {
  /** Minimum fingerprint score (0..1) to accept a fallback match. */
  readonly threshold: number;
  /** Required gap between the best and second-best fingerprint score. */
  readonly margin: number;
}

export const DEFAULT_RESOLVE_OPTIONS: ResolveOptions = { threshold: 0.9, margin: 0.05 };

export function newFaceKey(featureId: string, label: string): string {
  return `${featureId}/${label}`;
}

export function generatedKey(featureId: string, parentKey: string): string {
  return parentKey.length <= LONG_KEY ? `${featureId}/gen:(${parentKey})` : `${featureId}/gen@${sha256Hex(parentKey).slice(0, 32)}`;
}

export function splitKey(key: string, piece: number): string {
  return `${key}${SPLIT_SEPARATOR}${piece}`;
}


/**
 * Similarity in [0, 1] between a stored fingerprint and a candidate. Different surface or curve
 * classes score 0. Missing terms are dropped and the rest renormalised. The weights and the 5 mm
 * scale are heuristics, not tuned on real models (see the research notes).
 */
export function fingerprintScore(ref: Fingerprint, cand: Fingerprint): number {
  if (ref.type !== cand.type || ref.geom !== cand.geom) return 0;
  const terms: { w: number; s: number }[] = [];
  if (ref.area !== undefined && cand.area !== undefined) {
    const m = Math.max(ref.area, cand.area, 1e-9);
    terms.push({ w: 0.4, s: 1 - Math.abs(ref.area - cand.area) / m });
  }
  if (ref.length !== undefined && cand.length !== undefined) {
    const m = Math.max(ref.length, cand.length, 1e-9);
    terms.push({ w: 0.3, s: 1 - Math.abs(ref.length - cand.length) / m });
  }
  const d = Math.hypot(ref.centroid[0] - cand.centroid[0], ref.centroid[1] - cand.centroid[1], ref.centroid[2] - cand.centroid[2]);
  terms.push({ w: 0.3, s: 1 / (1 + d / 5) });
  if (ref.axis && cand.axis) {
    const dot = Math.abs(ref.axis[0] * cand.axis[0] + ref.axis[1] * cand.axis[1] + ref.axis[2] * cand.axis[2]);
    terms.push({ w: 0.3, s: Math.max(0, Math.min(1, dot)) });
  }
  const wsum = terms.reduce((a, t) => a + t.w, 0);
  return terms.reduce((a, t) => a + (t.w * t.s) / wsum, 0);
}


const PARALLEL_TOLERANCE = 1e-4;
const LENGTH_TOLERANCE = 1e-3;

/** ADR-019: every sub-shape a selection rule finds in a body, by position. Rules combine with "and". Pure and deterministic. */
export function selectTopo(type: TopoType, rule: TopoSelect, shape: TrackedShape): number[] {
  const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const isKey = (key: string, wanted: string): boolean => {
    if (key === wanted || key.startsWith(wanted + SPLIT_SEPARATOR)) return true;
    const alias = shape.aliases.get(wanted);
    return alias !== undefined && shape.items.some((i) => i.kind === 'face' && i.index === alias && i.key === key);
  };
  let found = shape.items.filter((i) => i.kind === type);
  if (rule.madeBy !== undefined) {
    const owner = rule.madeBy;
    const made = new Set(shape.items.filter((i) => i.kind === 'face' && i.createdBy === owner).map((i) => i.key));
    found = found.filter((i) => (type === 'face' ? i.createdBy === owner : (facesOfEdgeKey(i.key) ?? []).some((k) => made.has(k))));
  }
  if (rule.on) {
    const on = rule.on;
    found = found.filter((i) => on.some((k) => (type === 'face' ? isKey(i.key, k) : (facesOfEdgeKey(i.key) ?? []).some((f) => isKey(f, k)))));
  }
  if (rule.between) {
    const [a, b] = rule.between;
    found = found.filter((i) => {
      const f = facesOfEdgeKey(i.key);
      return f !== undefined && ((isKey(f[0], a) && isKey(f[1], b)) || (isKey(f[0], b) && isKey(f[1], a)));
    });
  }
  if (rule.geom !== undefined) found = found.filter((i) => i.fingerprint.geom === rule.geom);
  if (rule.radius !== undefined) found = found.filter((i) => i.fingerprint.radius !== undefined && Math.abs(i.fingerprint.radius - rule.radius!) < LENGTH_TOLERANCE);
  if (rule.parallel) {
    const d = rule.parallel;
    found = found.filter((i) => {
      const a = i.fingerprint.axis;
      if (!a) return false;
      if (type === 'edge') return i.fingerprint.geom === 'line' && 1 - Math.abs(dot(a, d)) < PARALLEL_TOLERANCE;
      return i.fingerprint.geom === 'plane' && Math.abs(dot(a, d)) < PARALLEL_TOLERANCE;
    });
  }
  if (rule.normal) found = found.filter((i) => i.fingerprint.geom === 'plane' && i.fingerprint.axis !== undefined && 1 - dot(i.fingerprint.axis, rule.normal!) < PARALLEL_TOLERANCE);
  if (rule.furthest && found.length > 0) {
    const far = Math.max(...found.map((i) => dot(i.fingerprint.centroid, rule.furthest!)));
    found = found.filter((i) => far - dot(i.fingerprint.centroid, rule.furthest!) < LENGTH_TOLERANCE);
  }
  if (rule.near && found.length > 0) {
    const p = rule.near;
    const d = (i: TrackedSubshape): number => Math.hypot(...i.fingerprint.centroid.map((v, k) => v - p[k]!));
    const best = Math.min(...found.map(d));
    found = found.filter((i) => d(i) - best < 1e-9);
  }
  return found.map((i) => i.index).sort((a, b) => a - b);
}

/** The edges between any piece of one face and any piece of the other, by position. */
function edgesBetween(key: string, edges: readonly TrackedSubshape[]): number[] {
  const wanted = facesOfEdgeKey(key);
  if (!wanted) return [];
  const is = (face: string, name: string): boolean => face === name || face.startsWith(name + SPLIT_SEPARATOR);
  return edges
    .filter((e) => {
      const f = facesOfEdgeKey(e.key);
      return f !== undefined && ((is(f[0], wanted[0]) && is(f[1], wanted[1])) || (is(f[0], wanted[1]) && is(f[1], wanted[0])));
    })
    .map((e) => e.index)
    .sort((a, b) => a - b);
}

/** Resolves one reference against the sub-shapes of a body state. */
export function resolveRef(ref: TopoRef, shape: TrackedShape, options: ResolveOptions = DEFAULT_RESOLVE_OPTIONS): ResolveResult {
  if (ref.query?.kind === 'select') {
    const found = selectTopo(ref.type, ref.query, shape);
    if (found.length === 0) return { state: 'lost', reason: 'no-key' };
    if (ref.cardinality === 'one' && found.length > 1) return { state: 'ambiguous', candidates: found, reason: 'split' };
    return { state: 'resolved', targets: found, method: 'key' };
  }
  const many = ref.cardinality === 'many';
  const sameType = shape.items.filter((i) => i.kind === ref.type);

  const exact = sameType.filter((i) => i.key === ref.key);
  if (exact.length === 1) return { state: 'resolved', targets: [exact[0]!.index], method: 'key' };
  if (exact.length > 1) return { state: 'ambiguous', candidates: exact.map((i) => i.index).sort((a, b) => a - b), reason: 'split' };

  const alias = shape.aliases.get(ref.key);
  if (alias !== undefined) return { state: 'resolved', targets: [alias], method: 'alias' };

  // An alias whose face was cut into pieces: the pieces are named alias~rank. Never a guess between them.
  const aliasPieces = [...shape.aliases].filter(([k]) => k.startsWith(ref.key + SPLIT_SEPARATOR)).map(([, i]) => i);
  if (aliasPieces.length > 0) {
    const sorted = [...new Set(aliasPieces)].sort((a, b) => a - b);
    if (many) return { state: 'resolved', targets: sorted, method: 'family' };
    return { state: 'ambiguous', candidates: sorted, reason: 'split' };
  }

  const family = sameType.filter((i) => i.key.startsWith(ref.key + SPLIT_SEPARATOR));
  if (family.length === 1) return { state: 'resolved', targets: [family[0]!.index], method: 'family' };
  if (family.length > 1) {
    const sorted = family.map((i) => i.index).sort((a, b) => a - b);
    if (many) return { state: 'resolved', targets: sorted, method: 'family' };
    return { state: 'ambiguous', candidates: sorted, reason: 'split' };
  }

  // An edge whose faces were cut into pieces is named by the pieces. When one edge runs between them, it is the one that was meant.
  const between = ref.type === 'edge' ? edgesBetween(ref.key, sameType) : [];
  if (between.length === 1 || (between.length > 1 && many)) return { state: 'resolved', targets: between, method: 'family' };

  const scored = sameType.map((i) => ({ index: i.index, score: fingerprintScore(ref.fingerprint, i.fingerprint) })).sort((a, b) => b.score - a.score || a.index - b.index);
  const best = scored[0];
  if (!best || best.score < options.threshold) return between.length > 1 ? { state: 'ambiguous', candidates: between, reason: 'split' } : { state: 'lost', reason: 'no-fingerprint-match' };
  if (many) {
    const accepted = scored.filter((s) => s.score >= options.threshold).map((s) => s.index).sort((a, b) => a - b);
    return { state: 'resolved', targets: accepted, method: 'fingerprint', score: best.score };
  }
  const second = scored[1]?.score ?? 0;
  if (best.score - second < options.margin) {
    const tied = scored.filter((s) => best.score - s.score < options.margin).map((s) => s.index).sort((a, b) => a - b);
    return { state: 'ambiguous', candidates: tied, reason: 'fingerprint-tie' };
  }
  return { state: 'resolved', targets: [best.index], method: 'fingerprint', score: best.score };
}

/**
 * Tracks keys through one kernel operation. `inputs` are the tracked shapes of the operation's
 * inputs, in input order. History entries that refer to an input that does not exist (for
 * example the implicit profile of an extrude) are ignored, and their outputs get new keys.
 */
export function trackShape(featureId: string, result: KernelResult, inputs: readonly TrackedShape[]): TrackedShape {
  const inputFace = (input: number, index: number): TrackedSubshape | undefined =>
    inputs[input]?.items.find((i) => i.kind === 'face' && i.index === index);
  const inputEdge = (input: number, index: number): TrackedSubshape | undefined =>
    inputs[input]?.items.find((i) => i.kind === 'edge' && i.index === index);

  const nFaces = result.faces.length;
  const faceKeys: (string | undefined)[] = result.faces.map(() => undefined);
  const faceCreator: (string | undefined)[] = result.faces.map(() => undefined);
  const candidates: { key: string; creator: string }[][] = result.faces.map(() => []);
  const aliases = new Map<string, number>();
  const splitGroups: { inKey: string; creator: string; outs: number[] }[] = [];
  const generatedFrom = new Map<number, { key: string }>();

  for (const m of result.history) {
    if (m.relation !== 'same' && m.relation !== 'modified') continue;
    if (m.from.kind !== 'face') continue;
    const src = inputFace(m.from.input, m.from.index);
    if (!src) continue;
    const faceOuts = m.to.filter((t) => t.kind === 'face' && t.index < nFaces);
    if (m.relation === 'same' && faceOuts.length === 1) {
      faceKeys[faceOuts[0]!.index] = src.key;
      faceCreator[faceOuts[0]!.index] = src.createdBy;
    } else if (m.relation === 'modified' && faceOuts.length === 1) {
      candidates[faceOuts[0]!.index]!.push({ key: src.key, creator: src.createdBy });
    } else if (faceOuts.length > 1) {
      splitGroups.push({ inKey: src.key, creator: src.createdBy, outs: faceOuts.map((t) => t.index) });
    }
  }

  for (const m of result.history) {
    if (m.relation !== 'generated') continue;
    const parent = m.from.kind === 'edge' ? inputEdge(m.from.input, m.from.index) : inputFace(m.from.input, m.from.index);
    if (!parent) continue;
    for (const t of m.to) if (t.kind === 'face' && t.index < nFaces) generatedFrom.set(t.index, { key: generatedKey(featureId, parent.key) });
  }

  for (const g of splitGroups) {
    const ordered = [...g.outs].sort((a, b) => {
      const ca = result.faces[a]!.fingerprint.centroid;
      const cb = result.faces[b]!.fingerprint.centroid;
      return ca[0] - cb[0] || ca[1] - cb[1] || ca[2] - cb[2];
    });
    ordered.forEach((out, rank) => {
      faceKeys[out] = splitKey(g.inKey, rank);
      faceCreator[out] = g.creator;
    });
  }

  // Faces keyed by history so far. A face that has no origin and no history (a fillet or chamfer
  // face) is keyed from the source edge: the edge between its two keyed neighbours.
  const historyKeys = [...faceKeys];
  for (let i = 0; i < nFaces; i++) {
    if (faceKeys[i] !== undefined) continue;
    const cands = candidates[i]!;
    if (cands.length > 0) {
      const sorted = [...cands].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      faceKeys[i] = sorted[0]!.key;
      faceCreator[i] = sorted[0]!.creator;
      for (const alias of sorted.slice(1)) aliases.set(alias.key, i);
      continue;
    }
    const gen = generatedFrom.get(i);
    if (gen !== undefined) {
      faceKeys[i] = gen.key;
      faceCreator[i] = featureId;
      continue;
    }
    const origin = result.faces[i]!.origin;
    if (origin !== undefined) {
      faceKeys[i] = newFaceKey(featureId, origin);
      faceCreator[i] = featureId;
      continue;
    }
    const sourceEdge = sourceEdgeKey(i, result, historyKeys);
    faceKeys[i] = sourceEdge !== undefined ? generatedKey(featureId, sourceEdge) : newFaceKey(featureId, `unlabeled:${i}`);
    faceCreator[i] = featureId;
  }

  // The aliases the inputs carry (names of faces that were merged into an input face) follow their faces through this
  // operation. A face that stays one face keeps its alias. A face cut into pieces gives its alias one key per piece,
  // ordered by centroid like the primary key, so a reference to the alias finds a family, never a guess (ADR-012).
  for (let input = 0; input < inputs.length; input++) {
    for (const [aliasKey, inIndex] of inputs[input]!.aliases) {
      const outs = new Set<number>();
      for (const m of result.history) {
        if (m.relation !== 'same' && m.relation !== 'modified') continue;
        if (m.from.kind !== 'face' || m.from.input !== input || m.from.index !== inIndex) continue;
        for (const t of m.to) if (t.kind === 'face' && t.index < nFaces) outs.add(t.index);
      }
      const ordered = byCentroid([...outs], result);
      if (ordered.length === 1) aliases.set(aliasKey, ordered[0]!);
      else ordered.forEach((out, rank) => aliases.set(splitKey(aliasKey, rank), out));
    }
  }

  const items: TrackedSubshape[] = result.faces.map((f, i) => ({
    kind: 'face',
    index: i,
    key: faceKeys[i]!,
    fingerprint: f.fingerprint,
    createdBy: faceCreator[i]!,
  }));
  result.edges.forEach((e, i) => {
    const [a, b] = e.faces ?? [];
    const adjacent = a !== undefined && b !== undefined && faceKeys[a] !== undefined && faceKeys[b] !== undefined;
    items.push({
      kind: 'edge',
      index: i,
      key: adjacent ? edgeKeyFromFaces(faceKeys[a]!, faceKeys[b]!) : `${featureId}/unkeyed:edge${i}`,
      fingerprint: e.fingerprint,
      createdBy: adjacent ? faceCreator[a] ?? featureId : featureId,
    });
  });
  return { items, aliases };
}

/** Face indices of a result, ordered by centroid (x, then y, then z): the order of the pieces of a split. */
function byCentroid(faces: readonly number[], result: KernelResult): number[] {
  return [...faces].sort((a, b) => {
    const ca = result.faces[a]!.fingerprint.centroid;
    const cb = result.faces[b]!.fingerprint.centroid;
    return ca[0] - cb[0] || ca[1] - cb[1] || ca[2] - cb[2];
  });
}

/**
 * The key of the edge a face was made from, when the face sits between exactly two keyed
 * neighbours (a fillet or chamfer face sits between the two faces of the rounded edge).
 */
function sourceEdgeKey(face: number, result: KernelResult, keys: readonly (string | undefined)[]): string | undefined {
  const others = new Set<string>();
  for (const e of result.edges) {
    if (!e.faces) continue;
    const [a, b] = e.faces;
    const other = a === face ? b : b === face ? a : undefined;
    if (other === undefined) continue;
    const k = keys[other];
    if (k !== undefined) others.add(k);
  }
  if (others.size !== 2) return undefined;
  const [ka, kb] = [...others].sort();
  return edgeKeyFromFaces(ka!, kb!);
}

/** A tracked shape with no sub-shapes, used as the input of a creation operation. */
export const EMPTY_TRACKED: TrackedShape = { items: [], aliases: new Map() };

/** Used by callers that need the mappings of a result, for tests and diagnostics. */
export function countRelations(history: readonly HistoryMapping[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const h of history) out[h.relation] = (out[h.relation] ?? 0) + 1;
  return out;
}

/**
 * A topology reference to a tracked face or edge, as a feature stores it. The feature it names is the one that
 * made the sub-shape, so the dependency graph orders the new feature after it. Undefined when the shape has no
 * such sub-shape. The reference is built from the tracked key and fingerprint, never from the kernel index.
 */
export function topoRefTo(shape: TrackedShape, kind: 'face' | 'edge', index: number): TopoRef | undefined {
  const item = shape.items.find((i) => i.kind === kind && i.index === index);
  if (!item) return undefined;
  const ref: TopoRef = { featureId: item.createdBy, type: kind, key: item.key, fingerprint: item.fingerprint, cardinality: 'one' };
  // One name can be on several: the pieces of a rim that something stands on, or the same face of two screws of one step. The name
  // alone does not say which. The place does.
  if (!shape.items.some((i) => i !== item && i.kind === kind && i.key === item.key)) return ref;
  // Read by people in the program, so to a hundredth of a millimetre.
  const [x, y, z] = item.fingerprint.centroid.map((v) => Math.round(v * 100) / 100 + 0);
  const near: readonly [number, number, number] = [x!, y!, z!];
  // faces(...) with near: gives a list of one, so the reference says the same.
  if (kind === 'face') return { ...ref, cardinality: 'many', query: { kind: 'select', on: [item.key], near } };
  const between = facesOfEdgeKey(item.key);
  return between ? { ...ref, query: { kind: 'select', between, near } } : ref;
}

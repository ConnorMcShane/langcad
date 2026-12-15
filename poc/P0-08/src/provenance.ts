// Provenance keys, history propagation and topology reference resolution.
//
// Key rules (all keys are built from document ids and labels, never from kernel data):
//   new sub-shape created by feature F with label L   ->  "F/L"            e.g. "f2/lat:e3", "f2/cap:top"
//   sub-shape generated from an input edge with key K ->  "F/gen@<hash(K)>" (long keys are hashed)
//   modified sub-shape keeps the key of its input     (identity carries through OCCT history)
//   split of key K into n pieces                      ->  "K~0" ... "K~(n-1)", ordered by centroid
//   merge of keys K1..Kn into one sub-shape          ->  primary = smallest key; others become aliases
//   edge key                                          ->  sorted "faceKeyA&faceKeyB" of its two faces
//
// Resolution order for a single-target reference: exact key, alias, split family, fingerprint.
// Each step returns one of: resolved | ambiguous | lost. Nothing is ever silently guessed.

import type { Fingerprint, TopoRef, TopoType } from './schema.ts';

export const SPLIT_SEPARATOR = '~';

export interface TrackedSubshape {
  readonly kind: TopoType;
  readonly index: number;
  readonly key: string;
  readonly fingerprint: Fingerprint;
}

export interface TrackedShape {
  readonly items: readonly TrackedSubshape[];
  /** Alias key to output index, created by merges. */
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

/** Short, deterministic 32-bit FNV-1a hash in hex. Used only to shorten long keys. */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function newFaceKey(featureId: string, label: string): string {
  return `${featureId}/${label}`;
}

export function generatedFromEdgeKey(featureId: string, edgeKey: string): string {
  return edgeKey.length <= 120 ? `${featureId}/gen:(${edgeKey})` : `${featureId}/gen@${fnv1a(edgeKey)}`;
}

export function splitKey(key: string, piece: number): string {
  return `${key}${SPLIT_SEPARATOR}${piece}`;
}

export function edgeKeyFromFaces(faceKeyA: string, faceKeyB: string): string {
  return faceKeyA < faceKeyB ? `${faceKeyA}&${faceKeyB}` : `${faceKeyB}&${faceKeyA}`;
}

/**
 * Similarity in [0, 1] between a stored fingerprint and a candidate. Different surface or
 * curve classes score 0. Missing terms are dropped and the rest are renormalised.
 * Weights and scales are heuristics (inference, tuned later on real models).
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
  const d = Math.hypot(
    ref.centroid[0] - cand.centroid[0],
    ref.centroid[1] - cand.centroid[1],
    ref.centroid[2] - cand.centroid[2],
  );
  terms.push({ w: 0.3, s: 1 / (1 + d / 5) }); // 5 mm scale
  if (ref.axis && cand.axis) {
    const dot = Math.abs(ref.axis[0] * cand.axis[0] + ref.axis[1] * cand.axis[1] + ref.axis[2] * cand.axis[2]);
    terms.push({ w: 0.3, s: Math.max(0, Math.min(1, dot)) });
  }
  const wsum = terms.reduce((a, t) => a + t.w, 0);
  return terms.reduce((a, t) => a + (t.w * t.s) / wsum, 0);
}

/** Resolves one reference against the sub-shapes of a body state. */
export function resolveRef(ref: TopoRef, shape: TrackedShape, options: ResolveOptions = DEFAULT_RESOLVE_OPTIONS): ResolveResult {
  const many = ref.cardinality === 'many';
  const sameType = shape.items.filter((i) => i.kind === ref.type);

  const exact = sameType.filter((i) => i.key === ref.key);
  if (exact.length === 1) return { state: 'resolved', targets: [exact[0]!.index], method: 'key' };

  const alias = shape.aliases.get(ref.key);
  if (alias !== undefined) return { state: 'resolved', targets: [alias], method: 'alias' };

  const family = sameType.filter((i) => i.key.startsWith(ref.key + SPLIT_SEPARATOR));
  if (family.length === 1) return { state: 'resolved', targets: [family[0]!.index], method: 'family' };
  if (family.length > 1) {
    const sorted = family.map((i) => i.index).sort((a, b) => a - b);
    if (many) return { state: 'resolved', targets: sorted, method: 'family' };
    return { state: 'ambiguous', candidates: sorted, reason: 'split' };
  }

  const scored = sameType
    .map((i) => ({ index: i.index, score: fingerprintScore(ref.fingerprint, i.fingerprint) }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < options.threshold) return { state: 'lost', reason: 'no-fingerprint-match' };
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

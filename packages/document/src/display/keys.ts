// Stable keys for display positions (ADR-006, "Display meshes").
//
// The viewport selects by position but must follow a selection across a regeneration, so each face,
// edge and vertex position of a body gets a key that survives it:
//   face   -> the provenance key of the face (for example "f1/cap:top"), from the body's tracked shape
//   edge   -> the provenance key of the edge (for example "f1/cap:top&f1/lat:e1")
//   vertex -> the sorted keys of the edges that meet at it, so a corner is named by the edges it joins
//
// Positions come from the kernel's tessellation, which reports the same counts as the tracked shape. Keys
// are derived from document ids and creation labels only. Never kernel indices or triangle indices.
//
// A key used by two positions is made unique by appending "#<occurrence>" to the later ones, and listed in
// `duplicates`. A position with no key is named "unkeyed:<kind>:<index>" and listed in `unkeyed`. Neither
// should happen for a healthy body; the caller can show them.
//
// The revision of a body rises whenever its state object changes. The regenerator reuses the state object
// of an unchanged body, so a body that did not change keeps its revision.

import type { V3 } from '@cad/language';
import type { TessellatedBody } from '../contracts/kernel';
import { sha256Hex } from '../core/sha256';
import type { BodyState } from '../regen/types';
import type { TrackedShape } from '../provenance/provenance';

/** Keys the longer than this are replaced by a hash, so keys stay short in the viewport and in errors. */
const LONG_KEY = 160;

export interface BodyDisplayKeys {
  readonly bodyId: string;
  readonly revision: number;
  /** One key per face position, in position order. */
  readonly faces: readonly string[];
  /** One key per edge position, in position order. */
  readonly edges: readonly string[];
  /** One key per vertex position, in position order. */
  readonly vertices: readonly string[];
  /** Keys that more than one position had, after the first. Empty for a healthy body. */
  readonly duplicates: readonly string[];
  /** Positions that had no tracked key. Empty for a healthy body. */
  readonly unkeyed: readonly string[];
}

/** Per body, the revision of its current state. Same state object, same revision; a new state, the next one. */
export class BodyRevisions {
  readonly #latest = new Map<string, { readonly state: BodyState; readonly revision: number }>();
  readonly #counter = new Map<string, number>();

  /** The revision of `state` for `bodyId`. Revisions of one body never repeat, even after the body is forgotten. */
  revisionOf(bodyId: string, state: BodyState): number {
    const seen = this.#latest.get(bodyId);
    if (seen && seen.state === state) return seen.revision;
    const revision = (this.#counter.get(bodyId) ?? 0) + 1;
    this.#counter.set(bodyId, revision);
    this.#latest.set(bodyId, { state, revision });
    return revision;
  }

  /** Drops the held state object. The revision counter is kept, so a later state still gets a new revision. */
  forget(bodyId: string): void {
    this.#latest.delete(bodyId);
  }
}

/**
 * The stable keys of one body's display positions. `tess` must be the tessellation of `body.token`. Pure:
 * it reads the tracked shape and the tessellation, and changes nothing.
 */
export function displayKeysOf(body: BodyState, tess: TessellatedBody, revision: number): BodyDisplayKeys {
  const unkeyed: string[] = [];
  const duplicates: string[] = [];
  const faceKey = trackedKeys(body.tracked, 'face');
  const edgeKey = trackedKeys(body.tracked, 'edge');

  const faces = unique(
    tess.faces.map((f, i) => positionKey(faceKey.get(f.index), 'face', i, unkeyed)),
    duplicates,
  );
  const edges = unique(
    tess.edges.map((e, i) => positionKey(edgeKey.get(e.index), 'edge', i, unkeyed)),
    duplicates,
  );
  const vertices = unique(vertexKeys(tess, edges, unkeyed), duplicates);
  return { bodyId: body.bodyId, revision, faces, edges, vertices, duplicates, unkeyed };
}

/** The sub-shape that the view shows under a key, which is numbered when several have the same name. */
export function indexOfShownKey(shape: TrackedShape, kind: 'face' | 'edge', shown: string): number | undefined {
  const named = (key: string): number[] => shape.items.filter((i) => i.kind === kind && i.key === key).map((i) => i.index).sort((a, b) => a - b);
  const exact = named(shown);
  if (exact.length > 0) return exact[0];
  const m = /^(.*)#(\d+)$/.exec(shown);
  return m ? named(m[1]!)[Number(m[2]) - 1] : undefined;
}

/** The key under which the view shows a sub-shape. */
export function shownKeyOf(shape: TrackedShape, kind: 'face' | 'edge', index: number): string | undefined {
  const item = shape.items.find((i) => i.kind === kind && i.index === index);
  if (!item) return undefined;
  const n = shape.items.filter((i) => i.kind === kind && i.key === item.key && i.index < index).length + 1;
  return n === 1 ? item.key : `${item.key}#${n}`;
}

/** Tracked keys of one kind, by sub-shape index. */
function trackedKeys(shape: TrackedShape, kind: 'face' | 'edge'): Map<number, string> {
  const out = new Map<number, string>();
  for (const item of shape.items) if (item.kind === kind) out.set(item.index, item.key);
  return out;
}

function positionKey(key: string | undefined, kind: string, index: number, unkeyed: string[]): string {
  if (key !== undefined) return key;
  unkeyed.push(`${kind}:${index}`);
  return `unkeyed:${kind}:${index}`;
}

/** Makes repeated keys unique: the first keeps its key, later ones get "#<occurrence>" and are reported. */
function unique(keys: readonly string[], duplicates: string[]): string[] {
  const seen = new Map<string, number>();
  return keys.map((k) => {
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n === 1) return k;
    const out = `${k}#${n}`;
    duplicates.push(out);
    return out;
  });
}

/**
 * A vertex is named by the sorted keys of the edges that start or end at its position. The tessellation gives
 * each edge's polyline, so an edge meets a vertex when its first or last point lies on it.
 */
function vertexKeys(tess: TessellatedBody, edgeKeys: readonly string[], unkeyed: string[]): string[] {
  const scale = Math.max(1, ...tess.vertices.map((v) => Math.hypot(v.position[0], v.position[1], v.position[2])));
  const tol = 1e-5 * scale;
  return tess.vertices.map((v, i) => {
    const incident: string[] = [];
    tess.edges.forEach((e, j) => {
      const p = e.points;
      if (p.length < 3) return;
      const n = p.length / 3;
      const ends: V3[] = [
        [p[0]!, p[1]!, p[2]!],
        [p[3 * (n - 1)]!, p[3 * (n - 1) + 1]!, p[3 * (n - 1) + 2]!],
      ];
      if (ends.some((q) => dist(q, v.position) <= tol)) incident.push(edgeKeys[j] ?? `edge:${j}`);
    });
    if (incident.length === 0) {
      unkeyed.push(`vertex:${i}`);
      return `unkeyed:vertex:${i}`;
    }
    const joined = [...new Set(incident)].sort().join(' | ');
    return joined.length <= LONG_KEY ? `v(${joined})` : `v@${sha256Hex(joined).slice(0, 40)}`;
  });
}

function dist(a: V3, b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

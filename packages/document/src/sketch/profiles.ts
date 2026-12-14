// Closed regions with holes, detected from solved sketch curves (pure geometry, no kernel).
//
// Method:
//   1. Pairwise intersections. Crossings and overlaps are errors, and the curves involved are
//      left out of the region search (the issue names them). A touch (an endpoint on another
//      curve, or tangent contact) splits the curves at that point; a shared endpoint does nothing.
//   2. Curves are split at their split points into pieces. Circles always split at angle 0 and
//      π, so every piece is a plain arc between two vertices.
//   3. Vertices are merged by distance (POINT_TOL). Pieces that dangle (a vertex with one piece)
//      are pruned and reported as OPEN_PROFILE, along with their entity ids.
//   4. Planar face tracing on the half-edge graph. Faces that have positive area are bounded
//      face outers (counter-clockwise walks). Clockwise simple cycles are hole boundaries, and
//      each belongs to the smallest outer that contains it. Clockwise cycles inside no outer
//      bound the unbounded face and are dropped.
//   5. Each bounded face is a region: an outer loop plus its holes. Loops are identified by the
//      sorted sketch entity ids that bound them, which is what features store.
//
// Splines are approximated by the polyline through their solved control points.

import type { SolverEntity } from '../contracts/solver';
import {
  type CurveShape,
  dist,
  intersectShapes,
  isClosed,
  type Pt,
  POINT_TOL,
  pointAt,
  pointInPolygon,
  sampleRange,
  crossingAngle,
  angleMod,
} from './geometry';

export interface SolvedCurve {
  readonly id: string;
  readonly shape: CurveShape;
}

/** A loop piece in plane-local coordinates, in traversal order. */
export type LoopCurve =
  | { readonly kind: 'line'; readonly start: readonly [number, number]; readonly end: readonly [number, number] }
  | { readonly kind: 'arc'; readonly center: readonly [number, number]; readonly radius: number; readonly startAngle: number; readonly sweep: number }
  | { readonly kind: 'circle'; readonly center: readonly [number, number]; readonly radius: number }
  | { readonly kind: 'spline'; readonly points: readonly (readonly [number, number])[] };

export interface LoopPiece {
  readonly entity: string;
  /** Position of this piece among the pieces of its entity, by parameter. */
  readonly index: number;
  /** How many pieces the entity has in the whole sketch. 1 means the label needs no suffix. */
  readonly count: number;
  readonly curve: LoopCurve;
}

export interface DetectedLoop {
  /** Sorted, unique sketch entity ids that bound the loop. */
  readonly entities: readonly string[];
  readonly pieces: readonly LoopPiece[];
}

export interface DetectedRegion {
  /** Canonical key built from the entity ids. Stable across coordinate edits. */
  readonly key: string;
  readonly outer: DetectedLoop;
  readonly holes: readonly DetectedLoop[];
  /** Area in mm², outer minus holes. */
  readonly area: number;
  /** True when another region has the same entity sets, so the selection cannot name one. */
  readonly ambiguous: boolean;
}

export type ProfileIssueCode = 'OPEN_PROFILE' | 'SELF_INTERSECTING' | 'OVERLAP' | 'DEGENERATE';

export interface ProfileIssue {
  readonly code: ProfileIssueCode;
  /** Sorted entity ids implicated. */
  readonly entities: readonly string[];
  readonly point?: Pt;
  readonly message: string;
}

export interface ProfileAnalysis {
  readonly regions: readonly DetectedRegion[];
  readonly issues: readonly ProfileIssue[];
}

// ---------- keys ----------

export function sortedUnique(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort();
}

/** Canonical key for a region from its outer entity ids and hole entity id sets. */
export function regionKey(outer: readonly string[], holes: readonly (readonly string[])[]): string {
  const h = holes.map((x) => sortedUnique(x).join(',')).sort();
  return `outer[${sortedUnique(outer).join(',')}]holes[${h.join('|')}]`;
}

// ---------- building solved curves ----------

/** Builds the curves of a solved sketch. Construction entities are excluded. */
export function curvesFromSolved(
  entities: readonly SolverEntity[],
  points: Readonly<Record<string, { readonly x: number; readonly y: number }>>,
  radii: Readonly<Record<string, number>>,
): SolvedCurve[] {
  const pt = (id: string): Pt => {
    const p = points[id];
    if (!p) throw new Error(`solved sketch has no point ${id}`);
    return { x: p.x, y: p.y };
  };
  const out: SolvedCurve[] = [];
  for (const e of entities) {
    if (e.construction) continue;
    switch (e.kind) {
      case 'point':
        break;
      case 'line':
        out.push({ id: e.id, shape: { kind: 'line', a: pt(e.start), b: pt(e.end) } });
        break;
      case 'circle': {
        const r = radii[e.id];
        if (r === undefined) throw new Error(`solved sketch has no radius for ${e.id}`);
        out.push({ id: e.id, shape: { kind: 'arc', center: pt(e.center), radius: r, startAngle: 0, sweep: Math.PI * 2 } });
        break;
      }
      case 'arc': {
        const r = radii[e.id];
        if (r === undefined) throw new Error(`solved sketch has no radius for ${e.id}`);
        const c = pt(e.center);
        const s = pt(e.start);
        const t = pt(e.end);
        const startAngle = Math.atan2(s.y - c.y, s.x - c.x);
        const endAngle = Math.atan2(t.y - c.y, t.x - c.x);
        // Zero sweep is a degenerate arc (start equals end); detectProfiles reports it.
        out.push({ id: e.id, shape: { kind: 'arc', center: c, radius: r, startAngle, sweep: angleMod(endAngle - startAngle) } });
        break;
      }
      case 'spline':
        out.push({ id: e.id, shape: { kind: 'spline', points: e.controlPoints.map(pt) } });
        break;
    }
  }
  return out;
}

// ---------- analysis ----------

function atEnd(s: CurveShape, p: Pt): boolean {
  return dist(p, pointAt(s, 0)) <= POINT_TOL || dist(p, pointAt(s, 1)) <= POINT_TOL;
}

interface Edge {
  readonly entity: string;
  readonly shape: CurveShape;
  readonly t0: number;
  readonly t1: number;
  readonly u: number;
  readonly v: number;
}

interface Cycle {
  /** Half-edge ids in traversal order. Half-edge 2k is edge k forward; 2k+1 is backward. */
  readonly hes: readonly number[];
  readonly area: number;
  readonly samples: readonly Pt[];
  readonly edgeKey: string;
}

function fail(code: ProfileIssueCode, entities: readonly string[], message: string, point?: Pt): ProfileIssue {
  return point ? { code, entities: sortedUnique(entities), point, message } : { code, entities: sortedUnique(entities), message };
}

/** Detects closed regions with holes, and reports open, crossing, overlapping and degenerate input. */
export function detectProfiles(curves: readonly SolvedCurve[]): ProfileAnalysis {
  const issues: ProfileIssue[] = [];
  const bad = new Set<string>();

  // Pass 1: crossings and overlaps. Those curves take no part in the region search.
  for (let i = 0; i < curves.length; i++) {
    for (let j = i + 1; j < curves.length; j++) {
      const A = curves[i]!;
      const B = curves[j]!;
      const r = intersectShapes(A.shape, B.shape);
      if (r.overlap) {
        bad.add(A.id);
        bad.add(B.id);
        issues.push(fail('OVERLAP', [A.id, B.id], `${A.id} and ${B.id} lie on top of each other`));
      }
      for (const h of r.hits) {
        if (atEnd(A.shape, h.p) || atEnd(B.shape, h.p)) continue;
        if (h.tangent) continue;
        if (crossingAngle(A.shape, h.ta, B.shape, h.tb) <= 1e-9) continue;
        bad.add(A.id);
        bad.add(B.id);
        issues.push(fail('SELF_INTERSECTING', [A.id, B.id], `${A.id} crosses ${B.id}`, h.p));
      }
    }
  }
  const good = curves.filter((c) => !bad.has(c.id));

  // Degenerate curves (zero-length lines, zero-sweep arcs) cannot bound anything.
  const usable: SolvedCurve[] = [];
  for (const c of good) {
    const s = c.shape;
    if (s.kind === 'line' && dist(s.a, s.b) <= POINT_TOL) {
      issues.push(fail('DEGENERATE', [c.id], `${c.id} has zero length`));
    } else if (s.kind === 'arc' && s.sweep <= 1e-12) {
      issues.push(fail('DEGENERATE', [c.id], `${c.id} has zero sweep`));
    } else {
      usable.push(c);
    }
  }

  // Pass 2: split points from touches (endpoint on a curve, or tangent contact).
  const splits: number[][] = usable.map((c) => (isClosed(c.shape) ? [0, 0.5, 1] : [0, 1]));
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const A = usable[i]!;
      const B = usable[j]!;
      for (const h of intersectShapes(A.shape, B.shape).hits) {
        const aEnd = atEnd(A.shape, h.p);
        const bEnd = atEnd(B.shape, h.p);
        if (aEnd && bEnd) continue;
        if (!aEnd) splits[i]!.push(h.ta);
        if (!bEnd) splits[j]!.push(h.tb);
      }
    }
  }

  // Pieces and vertices.
  const verts: Pt[] = [];
  const vertexOf = (p: Pt): number => {
    for (let k = 0; k < verts.length; k++) if (dist(verts[k]!, p) <= POINT_TOL) return k;
    verts.push(p);
    return verts.length - 1;
  };
  const pieceCount = new Map<string, number>();
  const rawEdges: Edge[] = [];
  usable.forEach((c, i) => {
    const ts = [...new Set(splits[i]!.map((t) => Math.round(t * 1e9) / 1e9))].sort((a, b) => a - b);
    const cleaned: number[] = [];
    for (const t of ts) if (cleaned.length === 0 || t - cleaned[cleaned.length - 1]! > 1e-9) cleaned.push(t);
    if (cleaned[0]! > 0) cleaned.unshift(0);
    if (cleaned[cleaned.length - 1]! < 1) cleaned.push(1);
    let made = 0;
    for (let k = 0; k + 1 < cleaned.length; k++) {
      const t0 = cleaned[k]!;
      const t1 = cleaned[k + 1]!;
      rawEdges.push({ entity: c.id, shape: c.shape, t0, t1, u: vertexOf(pointAt(c.shape, t0)), v: vertexOf(pointAt(c.shape, t1)) });
      made++;
    }
    pieceCount.set(c.id, made);
  });

  // A closed spline is one piece from a vertex to itself. Tracing handles such self-loops.
  let edges = rawEdges;

  // Prune dangling pieces (repeatedly): these are open profiles.
  const alive = edges.map(() => true);
  const adjacency: number[][] = verts.map(() => []);
  edges.forEach((e, k) => {
    adjacency[e.u]!.push(k);
    adjacency[e.v]!.push(k);
  });
  const deg = adjacency.map((a) => a.length);
  const queue: number[] = [];
  deg.forEach((d, v) => {
    if (d === 1) queue.push(v);
  });
  const dangling = new Set<string>();
  while (queue.length > 0) {
    const x = queue.pop()!;
    if (deg[x] !== 1) continue;
    const k = adjacency[x]!.find((e) => alive[e]);
    if (k === undefined) continue;
    alive[k] = false;
    const e = edges[k]!;
    dangling.add(e.entity);
    deg[e.u]!--;
    deg[e.v]!--;
    for (const y of [e.u, e.v]) if (deg[y] === 1) queue.push(y);
  }
  for (const id of [...dangling].sort()) {
    issues.push(fail('OPEN_PROFILE', [id], `${id} is not part of a closed loop`));
  }
  edges = edges.filter((_, k) => alive[k]);

  // Piece index among an entity's pieces, by parameter. Labels depend on it.
  const pieceIndex = new Map<Edge, number>();
  const byEntity = new Map<string, Edge[]>();
  for (const e of edges) {
    const list = byEntity.get(e.entity) ?? [];
    list.push(e);
    byEntity.set(e.entity, list);
  }
  for (const list of byEntity.values()) {
    list.sort((a, b) => a.t0 - b.t0).forEach((e, k) => pieceIndex.set(e, k));
  }

  // Half-edges and their sorted outgoing lists.
  const heCount = edges.length * 2;
  const heStart = (h: number): number => (h % 2 === 0 ? edges[h >> 1]!.u : edges[h >> 1]!.v);
  const heEnd = (h: number): number => (h % 2 === 0 ? edges[h >> 1]!.v : edges[h >> 1]!.u);
  // Direction of a half-edge as seen from its start vertex, taken from a short probe along the
  // piece rather than from the tangent. Two pieces that leave a vertex tangent to each other
  // (a circle touching a line) differ only in curvature, which a probe sees and a tangent does not.
  const heAngle = (h: number): number => {
    const e = edges[h >> 1]!;
    const forward = h % 2 === 0;
    const v = pointAt(e.shape, forward ? e.t0 : e.t1);
    const probeT = forward ? e.t0 + probeStep(e) : e.t1 - probeStep(e);
    const p = pointAt(e.shape, probeT);
    return Math.atan2(p.y - v.y, p.x - v.x);
  };
  const out: number[][] = verts.map(() => []);
  for (let h = 0; h < heCount; h++) out[heStart(h)]!.push(h);
  const pos = new Array<number>(heCount).fill(0);
  for (const list of out) {
    list.sort((a, b) => heAngle(a) - heAngle(b));
    list.forEach((h, k) => {
      pos[h] = k;
    });
  }
  // Next half-edge of a walk keeps the face on its left: the outgoing edge just before the
  // twin in counter-clockwise order at the end vertex.
  const nextHe = (h: number): number => {
    const list = out[heEnd(h)]!;
    const k = pos[h ^ 1]!;
    return list[(k - 1 + list.length) % list.length]!;
  };

  const heSamples = (h: number): Pt[] => {
    const e = edges[h >> 1]!;
    const pts = h % 2 === 0 ? sampleRange(e.shape, e.t0, e.t1) : sampleRange(e.shape, e.t0, e.t1).reverse();
    return pts;
  };

  // Walks, then simple cycles.
  const visited = new Array<boolean>(heCount).fill(false);
  const cycles: Cycle[] = [];
  for (let start = 0; start < heCount; start++) {
    if (visited[start]) continue;
    const walk: number[] = [];
    let cur = start;
    let guard = 0;
    do {
      visited[cur] = true;
      walk.push(cur);
      cur = nextHe(cur);
      guard++;
    } while (cur !== start && guard <= heCount);
    for (const cyc of splitSimple(walk, heStart)) {
      const samples: Pt[] = [];
      for (const h of cyc) {
        const s = heSamples(h);
        for (let k = samples.length === 0 ? 0 : 1; k < s.length; k++) samples.push(s[k]!);
      }
      const area = cyc.reduce((acc, h) => acc + heArea(edges[h >> 1]!, h % 2 === 0), 0);
      if (samples.length > 1 && dist(samples[0]!, samples[samples.length - 1]!) > POINT_TOL) {
        // A simple cycle closes by construction; this check guards against a broken walk.
        throw new Error('internal: a profile cycle did not close');
      }
      const edgeKey = sortedUnique(cyc.map((h) => edges[h >> 1]!.entity)).join(',');
      cycles.push({ hes: cyc, area, samples, edgeKey: `${edgeKey}#${cyc.map((h) => h >> 1).sort((a, b) => a - b).join(',')}` });
    }
  }

  const outers = cycles.filter((c) => c.area > 1e-12);
  const inners = cycles.filter((c) => c.area < -1e-12);
  const holesOf = new Map<Cycle, Cycle[]>(outers.map((o) => [o, []]));

  for (const w of inners) {
    let best: Cycle | undefined;
    for (const k of outers) {
      if (k.edgeKey === w.edgeKey) continue;
      const probe = w.samples.find((p) => distToBoundary(p, k.samples) > 1e-4);
      if (!probe || !pointInPolygon(probe, k.samples)) continue;
      if (best === undefined || k.area < best.area) best = k;
    }
    if (best) holesOf.get(best)!.push(w);
  }

  const toLoop = (cyc: Cycle): DetectedLoop => {
    const pieces: LoopPiece[] = cyc.hes.map((h) => {
      const e = edges[h >> 1]!;
      const forward = h % 2 === 0;
      const count = pieceCount.get(e.entity) ?? 1;
      return { entity: e.entity, index: pieceIndex.get(e) ?? 0, count, curve: loopCurve(e, forward) };
    });
    const merged = mergeFullCircle(pieces, byEntity);
    const entities = sortedUnique(merged.map((p) => p.entity));
    return { entities, pieces: merged };
  };

  const regions: DetectedRegion[] = outers.map((o) => {
    const holes = holesOf.get(o)!;
    const holeArea = holes.reduce((a, w) => a + Math.abs(w.area), 0);
    const outer = toLoop(o);
    const holeLoops = holes.map(toLoop);
    return {
      key: regionKey(outer.entities, holeLoops.map((h) => h.entities)),
      outer,
      holes: holeLoops,
      area: o.area - holeArea,
      ambiguous: false,
    };
  });

  const seen = new Map<string, number>();
  for (const r of regions) seen.set(r.key, (seen.get(r.key) ?? 0) + 1);
  const finalRegions = regions
    .map((r) => (seen.get(r.key)! > 1 ? { ...r, ambiguous: true } : r))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  return { regions: finalRegions, issues: sortIssues(issues) };
}

function sortIssues(issues: ProfileIssue[]): ProfileIssue[] {
  const rank: Record<ProfileIssueCode, number> = { SELF_INTERSECTING: 0, OVERLAP: 1, OPEN_PROFILE: 2, DEGENERATE: 3 };
  const keyOf = (i: ProfileIssue): string => `${rank[i.code]}|${i.entities.join(',')}`;
  const seen = new Set<string>();
  const out: ProfileIssue[] = [];
  for (const i of issues) {
    const k = keyOf(i);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(i);
  }
  return out.sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
}

function distToBoundary(p: Pt, poly: readonly Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const u = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    best = Math.min(best, Math.hypot(a.x + dx * u - p.x, a.y + dy * u - p.y));
  }
  return best;
}

/**
 * Splits a closed walk of half-edges into simple cycles, at every repeated vertex. A touch
 * between a hole and its outer loop makes one walk that visits the touch vertex twice; this
 * gives back the two loops.
 */
function splitSimple(walk: readonly number[], start: (h: number) => number): number[][] {
  const out: number[][] = [];
  const stack: number[] = [];
  const at = new Map<number, number>();
  for (const h of walk) {
    const s = start(h);
    const idx = at.get(s);
    if (idx !== undefined) {
      const cyc = stack.splice(idx);
      for (const x of cyc) at.delete(start(x));
      out.push(cyc);
    }
    at.set(s, stack.length);
    stack.push(h);
  }
  if (stack.length > 0) out.push(stack);
  return out;
}

/** Length of a piece, used to size the probe step. */
function pieceLength(e: Edge): number {
  const s = e.shape;
  if (s.kind === 'line') return dist(s.a, s.b) * (e.t1 - e.t0);
  if (s.kind === 'arc') return s.radius * s.sweep * (e.t1 - e.t0);
  return sampleRange(s, e.t0, e.t1).reduce((acc, p, k, arr) => (k === 0 ? 0 : acc + dist(arr[k - 1]!, p)), 0);
}

/** Parameter step that moves about PROBE_MM along the piece. */
const PROBE_MM = 1e-3;
function probeStep(e: Edge): number {
  const len = pieceLength(e);
  return len > 0 ? Math.min(PROBE_MM / len, (e.t1 - e.t0) / 2) * (e.t1 - e.t0) : 0;
}

/**
 * Exact signed area contribution (shoelace integral) of one piece traversed forward or
 * backward. Lines and arcs are exact; splines use their polyline. The sum over a closed cycle
 * is the enclosed area, positive when counter-clockwise.
 */
function heArea(e: Edge, forward: boolean): number {
  const s = e.shape;
  if (s.kind === 'line') {
    const a = pointAt(s, e.t0);
    const b = pointAt(s, e.t1);
    const [p, q] = forward ? [a, b] : [b, a];
    return (p.x * q.y - q.x * p.y) / 2;
  }
  if (s.kind === 'arc') {
    const span = (e.t1 - e.t0) * s.sweep;
    const th0 = s.startAngle + (forward ? e.t0 : e.t1) * s.sweep;
    const th1 = th0 + (forward ? span : -span);
    const { x: cx, y: cy } = s.center;
    const r = s.radius;
    const integral = cx * r * (Math.sin(th1) - Math.sin(th0)) + cy * r * (Math.cos(th0) - Math.cos(th1)) + r * r * (th1 - th0);
    return integral / 2;
  }
  const pts = sampleRange(s, e.t0, e.t1);
  const ordered = forward ? pts : pts.slice().reverse();
  let acc = 0;
  for (let k = 0; k + 1 < ordered.length; k++) {
    const p = ordered[k]!;
    const q = ordered[k + 1]!;
    acc += p.x * q.y - q.x * p.y;
  }
  return acc / 2;
}

function loopCurve(e: Edge, forward: boolean): LoopCurve {
  const s = e.shape;
  if (s.kind === 'line') {
    const a = pointAt(s, e.t0);
    const b = pointAt(s, e.t1);
    return forward
      ? { kind: 'line', start: [a.x, a.y], end: [b.x, b.y] }
      : { kind: 'line', start: [b.x, b.y], end: [a.x, a.y] };
  }
  if (s.kind === 'arc') {
    const span = (e.t1 - e.t0) * s.sweep;
    const from = forward ? e.t0 : e.t1;
    return {
      kind: 'arc',
      center: [s.center.x, s.center.y],
      radius: s.radius,
      startAngle: s.startAngle + from * s.sweep,
      sweep: forward ? span : -span,
    };
  }
  const pts = sampleRange(s, e.t0, e.t1);
  const ordered = forward ? pts : pts.slice().reverse();
  return { kind: 'spline', points: ordered.map((p) => [p.x, p.y] as const) };
}

/** Two pieces that together are one whole circle become one circle curve. */
function mergeFullCircle(pieces: LoopPiece[], byEntity: Map<string, Edge[]>): LoopPiece[] {
  if (pieces.length !== 2) return pieces;
  const [p, q] = pieces as [LoopPiece, LoopPiece];
  if (p.entity !== q.entity || p.count !== 2) return pieces;
  const list = byEntity.get(p.entity);
  const shape = list?.[0]?.shape;
  if (!shape || shape.kind !== 'arc' || !isClosed(shape)) return pieces;
  if (p.curve.kind !== 'arc' || q.curve.kind !== 'arc') return pieces;
  return [{ entity: p.entity, index: 0, count: 1, curve: { kind: 'circle', center: p.curve.center, radius: p.curve.radius } }];
}

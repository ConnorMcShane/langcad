// Closed regions with holes, detected from solved sketch curves (pure geometry, no kernel).
//
// Method (the planar arrangement of the curves):
//   1. Pairwise intersections. A crossing is reported (SELF_INTERSECTING) and does not remove
//      either curve. An overlap is split at the ends of the shared stretch. A tangent touch splits
//      the curves at the touch point. A shared endpoint does nothing.
//   2. Curves are split at their split points into pieces. Circles always split at angle 0 and
//      pi, so every piece is a plain arc between two vertices.
//   3. Vertices are merged by distance (POINT_TOL). Pieces that meet another piece between the
//      same vertices with the same midpoint are coincident. Opposite directions are the two sides
//      of a shared edge: one graph edge, with the other piece as its twin. The same direction puts
//      two pieces on one side: an OVERLAP. Pieces that dangle are pruned and reported as
//      OPEN_PROFILE.
//   4. Planar face tracing on the half-edge graph. Faces that have positive area are bounded
//      face outers (counter-clockwise walks). Clockwise simple cycles are hole boundaries, and
//      each belongs to the smallest outer that contains it. Clockwise cycles inside no outer
//      bound the unbounded face and are dropped. Every bounded face is a region: the minimal
//      closed faces of the arrangement, so two circles that cross give three regions.
//   5. Loops are identified by piece ids (the region key is made of them). An entity whose every
//      piece is in a loop is named by the entity id. Part of an entity is named `entity.index`,
//      where index is the piece's position among the entity's surviving pieces, by parameter.
//      Ids are stable while the geometry is unchanged. Moving a crossing changes the split points,
//      and with them the piece indices, so the keys of the affected regions change too.
//      A shared edge is one geometric edge, but each side's loop names the piece on its own side.
//
// Splines are approximated by the polyline through their solved control points.

import type { SolverEntity } from '../contracts/solver';
import {
  type CurveShape,
  dist,
  intersectShapes,
  isClosed,
  onShape,
  paramOf,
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
  | { readonly kind: 'spline'; readonly points: readonly (readonly [number, number])[] }
  /** P8-07. A whole ellipse: the only piece of its own loop (see withEllipses). */
  | { readonly kind: 'ellipse'; readonly center: readonly [number, number]; readonly majorRadius: number; readonly minorRadius: number; readonly rotation: number };

export interface LoopPiece {
  readonly entity: string;
  /** The id this piece is known by in region keys: the entity, or `entity.index` for part of it. */
  readonly id: string;
  /** Position of this piece among the pieces of its entity, by parameter. */
  readonly index: number;
  /** How many pieces the entity has in the whole sketch. 1 means the label needs no suffix. */
  readonly count: number;
  readonly curve: LoopCurve;
}

export interface DetectedLoop {
  /** Sorted, unique piece ids that bound the loop (see LoopPiece.id). */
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

/**
 * P8-07. ELLIPSE_CROSSING: an ellipse crosses or touches another curve or ellipse. ELLIPSE_NESTED: an ellipse lies inside a
 * region or another ellipse, or holds a curve. Both refuse the ellipse and the curves it meets (see withEllipses).
 */
export type ProfileIssueCode = 'OPEN_PROFILE' | 'SELF_INTERSECTING' | 'OVERLAP' | 'DEGENERATE' | 'ELLIPSE_CROSSING' | 'ELLIPSE_NESTED';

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
/** The regions of a sketch's curves and its ellipses (P8-07). Without ellipses this is the arrangement of the curves. */
export function detectProfiles(curves: readonly SolvedCurve[], ellipses: readonly SolvedEllipse[] = []): ProfileAnalysis {
  return ellipses.length === 0 ? detectArrangement(curves) : withEllipses(curves, ellipses);
}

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
  /**
   * A shared edge: the piece of the other side, which runs the opposite way between the same
   * vertices. The two pieces are one edge of the graph. Each side's loop names its own piece.
   */
  twin?: Edge;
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

function midpoint(e: Edge): Pt {
  return pointAt(e.shape, (e.t0 + e.t1) / 2);
}

/**
 * Coincident pieces. Two pieces between the same vertices with the same midpoint lie on one
 * curve. Opposite directions are the two sides of a shared edge, so they become one edge with a
 * twin. The same direction puts two pieces on one side: an OVERLAP, and both are dropped. Three
 * or more coincident pieces are also an OVERLAP.
 */
function mergeCoincident(raw: readonly Edge[], issues: ProfileIssue[]): Edge[] {
  const groups = new Map<string, Edge[]>();
  for (const e of raw) {
    const key = `${Math.min(e.u, e.v)}|${Math.max(e.u, e.v)}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const out: Edge[] = [];
  for (const list of groups.values()) {
    const clusters: Edge[][] = [];
    for (const e of list) {
      const m = midpoint(e);
      const c = clusters.find((cl) => dist(midpoint(cl[0]!), m) <= POINT_TOL);
      if (c) c.push(e);
      else clusters.push([e]);
    }
    for (const cl of clusters) {
      const [a, b] = cl;
      if (cl.length === 1) {
        out.push(a!);
      } else if (cl.length === 2 && a!.u !== a!.v && b!.u === a!.v && b!.v === a!.u) {
        a!.twin = b;
        out.push(a!);
      } else {
        const ids = cl.map((e) => e.entity);
        issues.push(fail('OVERLAP', ids, `${sortedUnique(ids).join(' and ')} lie on top of each other`));
      }
    }
  }
  return out;
}

/**
 * Detects closed regions with holes, and reports open, crossing, overlapping and degenerate input.
 * Crossings and overlaps do not remove curves: the curves are split there, and the regions are
 * the minimal closed faces of the resulting planar arrangement.
 */
function detectArrangement(curves: readonly SolvedCurve[]): ProfileAnalysis {
  const issues: ProfileIssue[] = [];

  // Degenerate curves (zero-length lines, zero-sweep arcs) cannot bound anything.
  const usable: SolvedCurve[] = [];
  for (const c of curves) {
    const s = c.shape;
    if (s.kind === 'line' && dist(s.a, s.b) <= POINT_TOL) {
      issues.push(fail('DEGENERATE', [c.id], `${c.id} has zero length`));
    } else if (s.kind === 'arc' && s.sweep <= 1e-12) {
      issues.push(fail('DEGENERATE', [c.id], `${c.id} has zero sweep`));
    } else {
      usable.push(c);
    }
  }

  // Pass 1: pairwise. A crossing is reported. An overlap is noted, and split at its ends in pass 2.
  const pairs: { i: number; j: number; overlap: boolean; hits: ReturnType<typeof intersectShapes>['hits'] }[] = [];
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const A = usable[i]!;
      const B = usable[j]!;
      const r = intersectShapes(A.shape, B.shape);
      pairs.push({ i, j, overlap: r.overlap, hits: r.hits });
      for (const h of r.hits) {
        if (atEnd(A.shape, h.p) || atEnd(B.shape, h.p)) continue;
        if (h.tangent) continue;
        if (crossingAngle(A.shape, h.ta, B.shape, h.tb) <= 1e-9) continue;
        issues.push(fail('SELF_INTERSECTING', [A.id, B.id], `${A.id} crosses ${B.id}`, h.p));
      }
    }
  }

  // Pass 2: split points. Every hit that is not a shared endpoint splits both curves. Along an
  // overlap, every end of one curve that lies on the other splits the other.
  const splits: number[][] = usable.map((c) => (isClosed(c.shape) ? [0, 0.5, 1] : [0, 1]));
  for (const { i, j, overlap, hits } of pairs) {
    const A = usable[i]!;
    const B = usable[j]!;
    for (const h of hits) {
      const aEnd = atEnd(A.shape, h.p);
      const bEnd = atEnd(B.shape, h.p);
      if (aEnd && bEnd) continue;
      if (!aEnd) splits[i]!.push(h.ta);
      if (!bEnd) splits[j]!.push(h.tb);
    }
    if (overlap) {
      for (const p of [pointAt(A.shape, 0), pointAt(A.shape, 1)]) if (onShape(B.shape, p)) splits[j]!.push(paramOf(B.shape, p));
      for (const p of [pointAt(B.shape, 0), pointAt(B.shape, 1)]) if (onShape(A.shape, p)) splits[i]!.push(paramOf(A.shape, p));
    }
  }

  // Pieces and vertices. Vertices are merged by distance.
  const verts: Pt[] = [];
  const vertexOf = (p: Pt): number => {
    for (let k = 0; k < verts.length; k++) if (dist(verts[k]!, p) <= POINT_TOL) return k;
    verts.push(p);
    return verts.length - 1;
  };
  const rawEdges: Edge[] = [];
  usable.forEach((c, i) => {
    const ts = [...new Set(splits[i]!.map((t) => Math.round(t * 1e9) / 1e9))].sort((a, b) => a - b);
    const cleaned: number[] = [];
    for (const t of ts) if (cleaned.length === 0 || t - cleaned[cleaned.length - 1]! > 1e-9) cleaned.push(t);
    if (cleaned[0]! > 0) cleaned.unshift(0);
    if (cleaned[cleaned.length - 1]! < 1) cleaned.push(1);
    for (let k = 0; k + 1 < cleaned.length; k++) {
      const t0 = cleaned[k]!;
      const t1 = cleaned[k + 1]!;
      rawEdges.push({ entity: c.id, shape: c.shape, t0, t1, u: vertexOf(pointAt(c.shape, t0)), v: vertexOf(pointAt(c.shape, t1)) });
    }
  });
  const edges = mergeCoincident(rawEdges, issues);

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
    if (e.twin) dangling.add(e.twin.entity);
    deg[e.u]!--;
    deg[e.v]!--;
    for (const y of [e.u, e.v]) if (deg[y] === 1) queue.push(y);
  }
  for (const id of [...dangling].sort()) {
    issues.push(fail('OPEN_PROFILE', [id], `${id} is not part of a closed loop`));
  }
  const live = edges.filter((_, k) => alive[k]);

  // Every surviving piece of the sketch (a shared edge contributes both of its pieces), with its
  // index among the pieces of its entity, by parameter. Piece ids and labels depend on these.
  const pieces: Edge[] = live.flatMap((e) => (e.twin ? [e, e.twin] : [e]));
  const byEntity = new Map<string, Edge[]>();
  for (const p of pieces) byEntity.set(p.entity, [...(byEntity.get(p.entity) ?? []), p]);
  const pieceIndex = new Map<Edge, number>();
  for (const list of byEntity.values()) {
    list.sort((a, b) => a.t0 - b.t0).forEach((p, k) => pieceIndex.set(p, k));
  }
  const countOf = (entity: string): number => byEntity.get(entity)?.length ?? 0;

  // Half-edges. Half-edge 2k is edge k from u to v, 2k+1 from v to u. The piece that bounds a
  // half-edge is the edge itself, or for a shared edge, its twin on the backward side. Its
  // direction is the traversal direction, so the twin is always walked forward.
  const heCount = live.length * 2;
  const piece = (h: number): Edge => {
    const e = live[h >> 1]!;
    return h % 2 === 0 ? e : (e.twin ?? e);
  };
  const loopForward = (h: number): boolean => h % 2 === 0 || live[h >> 1]!.twin !== undefined;
  const heStart = (h: number): number => (h % 2 === 0 ? live[h >> 1]!.u : live[h >> 1]!.v);
  const heEnd = (h: number): number => (h % 2 === 0 ? live[h >> 1]!.v : live[h >> 1]!.u);
  // Direction of a half-edge as seen from its start vertex, taken from a short probe along the
  // piece rather than from the tangent. Two pieces that leave a vertex tangent to each other
  // (a circle touching a line) differ only in curvature, which a probe sees and a tangent does not.
  const heAngle = (h: number): number => {
    const e = live[h >> 1]!;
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
    const e = live[h >> 1]!;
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
      const area = cyc.reduce((acc, h) => acc + heArea(piece(h), loopForward(h)), 0);
      if (samples.length > 1 && dist(samples[0]!, samples[samples.length - 1]!) > POINT_TOL) {
        // A simple cycle closes by construction; this check guards against a broken walk.
        throw new Error('internal: a profile cycle did not close');
      }
      const edgeKey = sortedUnique(cyc.map((h) => piece(h).entity)).join(',');
      cycles.push({ hes: cyc, area, samples, edgeKey: `${edgeKey}#${cyc.map((h) => h >> 1).sort((a, b) => a - b).join(',')}` });
    }
  }

  const outers = cycles.filter((c) => c.area > 1e-12);
  const inners = cycles.filter((c) => c.area < -1e-12);
  const holesOf = new Map<Cycle, Cycle[]>(outers.map((o) => [o, []]));

  const boxes = new Map<Cycle, readonly [number, number, number, number]>();
  const boxOf = (c: Cycle): readonly [number, number, number, number] => {
    const known = boxes.get(c) ?? boxAround(c.samples);
    boxes.set(c, known);
    return known;
  };
  for (const w of inners) {
    let best: Cycle | undefined;
    const box = boxOf(w);
    for (const k of outers) {
      if (k.edgeKey === w.edgeKey) continue;
      // Side by side, as most of the holes in a plate are: no sample of the one is in the other.
      const other = boxOf(k);
      if (box[0] > other[2] || box[2] < other[0] || box[1] > other[3] || box[3] < other[1]) continue;
      const probe = w.samples.find((p) => distToBoundary(p, k.samples) > 1e-4);
      if (!probe || !pointInPolygon(probe, k.samples)) continue;
      if (best === undefined || k.area < best.area) best = k;
    }
    if (best) holesOf.get(best)!.push(w);
  }

  // A loop names an entity when it uses every piece of it, and a single piece otherwise.
  const toLoop = (cyc: Cycle): DetectedLoop => {
    const used = new Map<string, Set<Edge>>();
    for (const h of cyc.hes) {
      const p = piece(h);
      used.set(p.entity, (used.get(p.entity) ?? new Set<Edge>()).add(p));
    }
    const loopPieces: LoopPiece[] = cyc.hes.map((h) => {
      const p = piece(h);
      const index = pieceIndex.get(p) ?? 0;
      const whole = used.get(p.entity)!.size === countOf(p.entity);
      return {
        entity: p.entity,
        index,
        count: countOf(p.entity),
        id: whole ? p.entity : pieceId(p.entity, index),
        curve: loopCurve(p, loopForward(h)),
      };
    });
    const merged = mergeFullCircle(loopPieces);
    return { entities: sortedUnique(merged.map((p) => p.id)), pieces: merged };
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

/** The id of one piece of an entity, used in region keys when a loop takes part of the entity. */
export function pieceId(entity: string, index: number): string {
  return `${entity}.${index}`;
}

function sortIssues(issues: ProfileIssue[]): ProfileIssue[] {
  const rank: Record<ProfileIssueCode, number> = { SELF_INTERSECTING: 0, OVERLAP: 1, OPEN_PROFILE: 2, DEGENERATE: 3, ELLIPSE_CROSSING: 4, ELLIPSE_NESTED: 5 };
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

/** The smallest box around the points: left, bottom, right, top. */
function boxAround(points: readonly Pt[]): readonly [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    box[0] = Math.min(box[0], p.x);
    box[1] = Math.min(box[1], p.y);
    box[2] = Math.max(box[2], p.x);
    box[3] = Math.max(box[3], p.y);
  }
  return box;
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

/** Two arcs that together make a whole circle become one circle curve. */
function mergeFullCircle(pieces: LoopPiece[]): LoopPiece[] {
  if (pieces.length !== 2) return pieces;
  const [p, q] = pieces as [LoopPiece, LoopPiece];
  if (p.entity !== q.entity || p.id !== q.id || p.id !== p.entity) return pieces;
  if (p.curve.kind !== 'arc' || q.curve.kind !== 'arc') return pieces;
  if (Math.abs(Math.abs(p.curve.sweep) + Math.abs(q.curve.sweep) - Math.PI * 2) > 1e-9) return pieces;
  return [{ entity: p.entity, index: 0, count: 1, id: p.entity, curve: { kind: 'circle', center: p.curve.center, radius: p.curve.radius } }];
}

// ---------- ellipses (P8-07) ----------
//
// An ellipse is not an arc, so it stays out of the arrangement. It is tested against the other curves by its sampled outline
// (a closed polyline): a clean ellipse is one region on its own. An ellipse that crosses or touches another curve, lies inside
// a region or another ellipse, or holds a curve, is refused by name, and so are the curves it meets: they are left out of the
// regions, so no region can be chosen that would silently ignore the ellipse. Nothing here is guessed from a sample alone:
// the samples decide only which curves are tested, and the crossing test is the arrangement's own intersection.

export interface SolvedEllipse {
  readonly id: string;
  readonly center: Pt;
  readonly majorRadius: number;
  readonly minorRadius: number;
  readonly rotation: number;
}

/** Samples on the outline of an ellipse, closed (the first point is not repeated). */
const ELLIPSE_SAMPLES = 256;
const LOOP_SAMPLES = 128;

export function ellipseOutline(e: SolvedEllipse, n = ELLIPSE_SAMPLES): Pt[] {
  const c = Math.cos(e.rotation);
  const s = Math.sin(e.rotation);
  const out: Pt[] = [];
  for (let k = 0; k < n; k++) {
    const t = (2 * Math.PI * k) / n;
    const x = e.majorRadius * Math.cos(t);
    const y = e.minorRadius * Math.sin(t);
    out.push({ x: e.center.x + x * c - y * s, y: e.center.y + x * s + y * c });
  }
  return out;
}

/** The solved ellipses of a sketch, from its solver entities and solved shapes (construction ellipses are excluded). */
export function ellipsesFromSolved(
  entities: readonly SolverEntity[],
  points: Readonly<Record<string, { readonly x: number; readonly y: number }>>,
  shapes: Readonly<Record<string, { readonly majorRadius: number; readonly minorRadius: number; readonly rotation: number }>> | undefined,
): SolvedEllipse[] {
  const out: SolvedEllipse[] = [];
  for (const e of entities) {
    if (e.kind !== 'ellipse' || e.construction) continue;
    const c = points[e.center];
    const shape = shapes?.[e.id];
    if (!c) throw new Error(`solved sketch has no point ${e.center}`);
    if (!shape) throw new Error(`solved sketch has no shape for ${e.id}`);
    out.push({ id: e.id, center: { x: c.x, y: c.y }, majorRadius: shape.majorRadius, minorRadius: shape.minorRadius, rotation: shape.rotation });
  }
  return out;
}

/** A point on a curve's start, for the containment test. */
function startOf(s: CurveShape): Pt {
  if (s.kind === 'line') return s.a;
  if (s.kind === 'arc') return { x: s.center.x + s.radius * Math.cos(s.startAngle), y: s.center.y + s.radius * Math.sin(s.startAngle) };
  return s.points[0]!;
}

/** A polygon along a loop's pieces, in traversal order. Used only for the containment test. */
function loopPolygon(loop: DetectedLoop): Pt[] {
  const out: Pt[] = [];
  for (const p of loop.pieces) {
    const c = p.curve;
    if (c.kind === 'line') out.push({ x: c.start[0], y: c.start[1] });
    else if (c.kind === 'spline') for (const q of c.points) out.push({ x: q[0], y: q[1] });
    else if (c.kind === 'arc') {
      for (let k = 0; k <= 32; k++) {
        const a = c.startAngle + (c.sweep * k) / 32;
        out.push({ x: c.center[0] + c.radius * Math.cos(a), y: c.center[1] + c.radius * Math.sin(a) });
      }
    } else if (c.kind === 'circle') {
      for (let k = 0; k < LOOP_SAMPLES; k++) {
        const a = (2 * Math.PI * k) / LOOP_SAMPLES;
        out.push({ x: c.center[0] + c.radius * Math.cos(a), y: c.center[1] + c.radius * Math.sin(a) });
      }
    } else {
      for (const q of ellipseOutline({ id: '', center: { x: c.center[0], y: c.center[1] }, majorRadius: c.majorRadius, minorRadius: c.minorRadius, rotation: c.rotation }, LOOP_SAMPLES)) out.push(q);
    }
  }
  return out;
}

function withEllipses(curves: readonly SolvedCurve[], ellipses: readonly SolvedEllipse[]): ProfileAnalysis {
  // Pass 1: the arrangement of the curves alone. Its regions are the containers an ellipse might lie in.
  const first = detectArrangement(curves);
  const outlines = new Map(ellipses.map((e) => [e.id, ellipseOutline(e)] as const));
  const bad = new Map<string, ProfileIssue>();
  const excluded = new Set<string>();
  const refuse = (code: ProfileIssueCode, self: string, other: string, sentence: string, extra: readonly string[] = []) => {
    const cur = bad.get(self);
    const entities = sortedUnique([self, other, ...extra, ...(cur?.entities ?? [])]);
    if (cur) {
      bad.set(self, { ...cur, entities, message: `${cur.message} ${sentence}` });
    } else {
      bad.set(self, { code, entities, message: sentence });
    }
    for (const x of [other, ...extra]) excluded.add(x);
    excluded.add(self);
  };
  for (const e of ellipses) {
    const outline = outlines.get(e.id)!;
    const shape: CurveShape = { kind: 'spline', points: outline };
    for (const c of curves) {
      const hit = intersectShapes(shape, c.shape);
      if (hit.overlap || hit.hits.length > 0) {
        refuse('ELLIPSE_CROSSING', e.id, c.id, `The ellipse '${e.id}' crosses or touches '${c.id}'. An ellipse cannot share a region with other curves yet, so neither is used.`);
      } else if (pointInPolygon(startOf(c.shape), outline)) {
        refuse('ELLIPSE_NESTED', e.id, c.id, `'${c.id}' lies inside the ellipse '${e.id}'. Nested curves are not built yet, so neither is used.`);
      }
    }
    for (const f of ellipses) {
      if (f.id === e.id) continue;
      const fl = outlines.get(f.id)!;
      const crosses = intersectShapes(shape, { kind: 'spline', points: fl }).hits.length > 0;
      if (crosses) refuse('ELLIPSE_CROSSING', e.id, f.id, `The ellipses '${e.id}' and '${f.id}' cross or touch. Neither is used.`);
      else if (pointInPolygon(f.center, outline)) refuse('ELLIPSE_NESTED', e.id, f.id, `The ellipse '${f.id}' lies inside '${e.id}'. Nested ellipses are not built yet, so neither is used.`);
    }
    for (const r of first.regions) {
      if (pointInPolygon(e.center, loopPolygon(r.outer))) {
        const owners = r.outer.entities;
        refuse('ELLIPSE_NESTED', e.id, owners[0] ?? '', `The ellipse '${e.id}' lies inside a region made of ${owners.map((o) => `'${o}'`).join(', ')}. Nested ellipses are not built yet, so neither is used.`, owners.slice(1));
      }
    }
  }

  // Pass 2: the arrangement of the curves that no ellipse refused, then one region per clean ellipse.
  const rest = curves.filter((c) => !excluded.has(c.id));
  const second = detectArrangement(rest);
  const regions: DetectedRegion[] = [...second.regions];
  for (const e of ellipses) {
    if (bad.has(e.id)) continue;
    regions.push({
      key: regionKey([e.id], []),
      outer: {
        entities: [e.id],
        pieces: [{ entity: e.id, id: e.id, index: 0, count: 1, curve: { kind: 'ellipse', center: [e.center.x, e.center.y], majorRadius: e.majorRadius, minorRadius: e.minorRadius, rotation: e.rotation } }],
      },
      holes: [],
      area: Math.PI * e.majorRadius * e.minorRadius,
      ambiguous: false,
    });
  }
  return { regions, issues: [...second.issues, ...bad.values()] };
}

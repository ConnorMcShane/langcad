/**
 * Paths and sweeps: the kernel operations `path` and `sweep` (contract.ts). Research: docs/notes/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md
 * sections 2 and 7.
 *
 * A path is a chain of connected lines, arcs and splines. It is refused when its edges meet each other, fold back, or
 * close on the start. A sweep moves each profile (outer loop, then holes) along the path. Every result face is named
 * from its source: a lateral face by its profile segment and path edge (`lat:<profile>/<path>`), a cap by `cap:start` or
 * `cap:end`, and a round-corner face by the path vertex it belongs to (`corner:<a>+<b>:<plane|band>`). A face whose source
 * cannot be proved is left without a name and is not guessed.
 *
 * Sweeps always pick an explicit corner transition: the library's default (Transformed) gives an invalid solid at a
 * corner. The parallel orientation mode is not offered: it is wrong on bends.
 */
import { KernelError } from './errors.js';
import type { Handle, OcctAdapter } from './occt/adapter.js';
import type { Kernel, Scope, SweepResult } from './kernel.js';
import type { HistoryMapping, OutAddr } from './contract.js';
import { MIN_LENGTH, MIN_VOLUME, POINT_TOL, checkProfile, degenerate, finite, invalid, unitVec3, vec3 } from './validate.js';
import type { CornerMode, PathSegment3, PlanarProfile, ProfileLoop, SweepOrientation, Vec3 } from './types.js';

/** A path as the kernel built it: labels and positions per edge, in the order the caller gave them. */
export interface PathRecord {
  /** Label of each edge, in construction order. */
  labels: string[];
  /** Position of each construction edge in the path wire's edge list. */
  positions: number[];
  kinds: ('line' | 'arc' | 'spline' | 'helix')[];
  /** Smallest radius of curvature of each edge (Infinity for a line). */
  radii: number[];
  /** Tangent (unit) at the start and at the end of each edge. */
  startTangents: Vec3[];
  endTangents: Vec3[];
  /** Points where one edge meets the next, in construction order. One fewer than the edges. */
  vertices: Vec3[];
  start: Vec3;
  end: Vec3;
  length: number;
  /** An edge path (edge-path.ts): each chain edge's index in the body, its direction, and whether the chain closes. */
  edgeChain?: { source: number[]; reversed: boolean[]; closed: boolean };
}

/** A profile token's data, as the session records it. */
export interface ProfileInput {
  planar: PlanarProfile;
  /** Per construction edge (outer loop first, then holes): its label and its position in the profile face. */
  segments: { label: string; edge: number }[];
}

export interface PathInput {
  wire: Handle;
  record: PathRecord;
}

export interface SweepSpec {
  orientation: SweepOrientation;
  corner: CornerMode;
  up?: Vec3;
  twist?: number;
}

// ---- small vector helpers ------------------------------------------------------------------------

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const dist = (a: Vec3, b: Vec3): number => norm(sub(a, b));
const unit = (a: Vec3): Vec3 => {
  const n = norm(a);
  return [a[0] / n, a[1] / n, a[2] / n];
};

/** Radius of the circle through three points, or Infinity when they are collinear. */
function circumradius(a: Vec3, b: Vec3, c: Vec3): number {
  const k = norm(cross(sub(b, a), sub(c, a)));
  if (k < POINT_TOL) return Infinity;
  return (dist(a, b) * dist(b, c) * dist(c, a)) / (2 * k);
}

// ---- profile frame and loops ---------------------------------------------------------------------

/** The profile's plane: origin, normal, and a map from 2D profile coordinates to 3D (as Kernel.profileFace draws it). */
export function profileFrame(profile: PlanarProfile): { o: Vec3; n: Vec3; to3: (p: readonly [number, number]) => Vec3 } {
  const o = vec3('sweep', 'frame.origin', profile.frame.origin);
  const n = unitVec3('sweep', 'frame.normal', profile.frame.normal);
  const xRaw = vec3('sweep', 'frame.xDir', profile.frame.xDir);
  const d = dot(xRaw, n);
  const xp: Vec3 = [xRaw[0] - d * n[0], xRaw[1] - d * n[1], xRaw[2] - d * n[2]];
  if (norm(xp) < 1e-7) throw degenerate('sweep', 'frame.xDir is parallel to frame.normal');
  const x = unit(xp);
  const y: Vec3 = cross(n, x);
  const to3 = (p: readonly [number, number]): Vec3 => [o[0] + p[0] * x[0] + p[1] * y[0], o[1] + p[0] * x[1] + p[1] * y[1], o[2] + p[0] * x[2] + p[1] * y[2]];
  return { o, n, to3 };
}

/** Labels of the profile's edges in construction order (outer loop first), as Kernel.profileFace labels them. */
export function profileLabels(profile: PlanarProfile): string[] {
  const out: string[] = [];
  [profile.outer, ...(profile.holes ?? [])].forEach((loop, index) => {
    if (loop.kind === 'circle' || loop.kind === 'ellipse') out.push(loop.label ?? `loop${index}`);
    else loop.segments.forEach((seg, i) => out.push(seg.label ?? `loop${index}.${i}`));
  });
  return out;
}

/** Edges of the profile's loops in construction order: one entry per loop, as wires. */
export interface BuiltLoop {
  wire: Handle;
  /** Construction edges of this loop, in order. */
  edges: Handle[];
}

export function buildLoops(occt: OcctAdapter, s: Scope, profile: PlanarProfile): BuiltLoop[] {
  const f = profileFrame(profile);
  return [profile.outer, ...(profile.holes ?? [])].map((loop: ProfileLoop): BuiltLoop => {
    const edges: Handle[] = [];
    if (loop.kind === 'ellipse') {
      const [end, mid] = [f.to3([Math.cos(loop.rotation), Math.sin(loop.rotation)]), f.to3([0, 0])];
      edges.push(s.own(occt.ellipseEdge(f.to3(loop.center), f.n, sub(end, mid), loop.majorRadius, loop.minorRadius)));
    } else if (loop.kind === 'circle') {
      edges.push(s.own(occt.circleEdge(f.to3(loop.center), f.n, loop.radius)));
    } else {
      let cur = loop.start;
      for (const seg of loop.segments) {
        if (seg.kind === 'line') {
          edges.push(s.own(occt.lineEdge(f.to3(cur), f.to3(seg.to))));
          cur = seg.to;
        } else if (seg.kind === 'arc') {
          edges.push(s.own(occt.arcEdge(f.to3(cur), f.to3(seg.via), f.to3(seg.to))));
          cur = seg.to;
        } else {
          edges.push(s.own(occt.splineEdge([f.to3(cur), ...seg.through.map(f.to3)])));
          cur = seg.through[seg.through.length - 1]!;
        }
      }
    }
    return { wire: s.own(occt.wire(edges)), edges };
  });
}

/** Position in `wire`'s edge list of each part edge, matched by curve midpoint (makeWire copies its edges). */
export function positionsIn(occt: OcctAdapter, s: Scope, wire: Handle, parts: readonly Handle[]): number[] {
  const wireEdges = occt.subShapes(wire, 'edge').map((e) => s.own(e));
  const mids = wireEdges.map((e) => occt.curveMidpoint(e));
  const used = new Set<number>();
  return parts.map((p) => {
    const m = occt.curveMidpoint(p);
    const j = mids.findIndex((x, idx) => !used.has(idx) && dist(x, m) < 1e-6);
    if (j < 0) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'sweep', message: 'an edge of the profile has no match in its wire' });
    used.add(j);
    return j;
  });
}

// ---- paths ---------------------------------------------------------------------------------------

/**
 * The solid of a library result, and a map from its raw face positions to its own. A result that is a compound around
 * one solid gives that solid; anything else must be a solid already.
 */
export function solidOfRaw(occt: OcctAdapter, s: Scope, result: Handle): { solid: Handle; faceMap: (p: number) => number } {
  if (occt.shapeType(result) === 'solid') return { solid: s.own(result), faceMap: (p) => p };
  const inner = occt.subShapes(result, 'solid');
  if (inner.length !== 1) throw new KernelError({ reason: 'SWEEP_FAILED', feature: 'sweep', message: `the result has ${inner.length} solids where one was expected` });
  const solid = s.own(inner[0]!);
  const map = occt.indexedIn(solid, result, 'face');
  return { solid, faceMap: (p) => map[p] ?? -1 };
}

/** Unit tangent at the start or the end of an edge, from points a short step inside the curve. */
function tangentAt(occt: OcctAdapter, edge: Handle, atEnd: boolean): Vec3 {
  const r = occt.curveRange(edge);
  const step = (r.last - r.first) * 1e-5;
  const t0 = atEnd ? r.last : r.first;
  const t1 = atEnd ? r.last - step : r.first + step;
  const p0 = occt.curvePoint(edge, t0);
  const p1 = occt.curvePoint(edge, t1);
  return atEnd ? unit(sub(p0, p1)) : unit(sub(p1, p0));
}

/** Path record of any wire (a path op or a helix): kinds, radii and tangents per edge, from the wire's own edges. */
export function recordOfWire(occt: OcctAdapter, s: Scope, wire: Handle, labels: readonly string[], kinds: PathRecord['kinds'], radii: readonly number[], edges: readonly Handle[], vertices: readonly Vec3[], start: Vec3, end: Vec3): PathRecord {
  const positions = positionsIn(occt, s, wire, edges);
  const length = edges.reduce((acc, e) => acc + occt.length(e), 0);
  return {
    labels: [...labels],
    positions,
    kinds: [...kinds],
    radii: [...radii],
    startTangents: edges.map((e) => tangentAt(occt, e, false)),
    endTangents: edges.map((e) => tangentAt(occt, e, true)),
    vertices: [...vertices],
    start,
    end,
    length,
  };
}

/**
 * A path from its segments. Refused in typed errors: a zero-length segment, an arc through collinear points, a path that
 * closes on its start, two edges that meet away from their shared vertex, and a path that folds back on itself.
 */
/**
 * A chain of segments as one wire. An open chain (the default) must not return to its start. A closed one (`closed`, for a
 * surface) must end on its start: the last and the first edge then meet there, and no other pair may meet.
 */
export function buildPath(
  occt: OcctAdapter,
  s: Scope,
  startIn: readonly number[],
  segments: readonly PathSegment3[],
  options: { closed?: boolean } = {},
): { wire: Handle; record: PathRecord } {
  const closed = options.closed === true;
  const start = vec3('path', 'start', startIn);
  if (!Array.isArray(segments) || segments.length === 0) throw invalid('path', 'a path needs at least one segment');
  const labels = segments.map((seg, i) => seg.label ?? `path${i}`);
  if (new Set(labels).size !== labels.length) throw invalid('path', 'two segments share a label');
  const edges: Handle[] = [];
  const kinds: PathRecord['kinds'] = [];
  const radii: number[] = [];
  const vertices: Vec3[] = [];
  let cur: Vec3 = start;
  segments.forEach((seg, i) => {
    const at = `segment ${i} (${labels[i]})`;
    if (seg.kind === 'line') {
      const to = vec3('path', `${at} end`, seg.to);
      if (dist(cur, to) < POINT_TOL) throw degenerate('path', `${at} is a zero-length line`);
      edges.push(s.own(occt.lineEdge(cur, to)));
      kinds.push('line');
      radii.push(Infinity);
      cur = to;
    } else if (seg.kind === 'arc') {
      const via = vec3('path', `${at} via`, seg.via);
      const to = vec3('path', `${at} end`, seg.to);
      if (dist(cur, via) < POINT_TOL || dist(via, to) < POINT_TOL) throw degenerate('path', `${at} has a zero-length arc chord`);
      const R = circumradius(cur, via, to);
      if (!Number.isFinite(R)) throw degenerate('path', `${at} arc points are collinear`);
      edges.push(s.own(occt.arcEdge(cur, via, to)));
      kinds.push('arc');
      radii.push(R);
      cur = to;
    } else if (seg.kind === 'spline') {
      if (!Array.isArray(seg.through) || seg.through.length < 2) throw invalid('path', `${at} spline needs at least 2 points after its start`);
      const through: readonly unknown[] = seg.through;
      const pts: Vec3[] = [cur, ...through.map((p, j: number) => vec3('path', `${at} point ${j}`, p))];
      for (let j = 1; j < pts.length; j++) if (dist(pts[j - 1]!, pts[j]!) < POINT_TOL) throw degenerate('path', `${at} repeats a point`);
      let R = Infinity;
      for (let j = 1; j + 1 < pts.length; j++) R = Math.min(R, circumradius(pts[j - 1]!, pts[j]!, pts[j + 1]!));
      edges.push(s.own(occt.splineEdge(pts)));
      kinds.push('spline');
      radii.push(R);
      cur = pts[pts.length - 1]!;
    } else {
      throw invalid('path', `${at} has an unknown kind`);
    }
    if (i < segments.length - 1) vertices.push(cur);
  });

  const closes = dist(cur, start) < 1e-6;
  if (closed && !closes) throw invalid('path', 'the chain is closed, so its last point must be its first point');
  if (!closed && closes) {
    throw new KernelError({ reason: 'SELF_INTERSECTING_PATH', feature: 'path', message: 'the path ends where it starts, so it closes on itself' });
  }
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 2; j < edges.length; j++) {
      // A closed chain meets itself at its start: its first and last edges are the only such pair, and it is allowed.
      if (closed && i === 0 && j === edges.length - 1) continue;
      const d = occt.distance(edges[i]!, edges[j]!);
      if (d < 1e-6) {
        throw new KernelError({ reason: 'SELF_INTERSECTING_PATH', feature: 'path', message: `${labels[i]} and ${labels[j]} meet, so the path crosses itself` });
      }
    }
  }
  for (let i = 0; i + 1 < edges.length; i++) {
    const out = tangentAt(occt, edges[i]!, true);
    const inn = tangentAt(occt, edges[i + 1]!, false);
    if (dot(out, inn) < -0.999) {
      throw new KernelError({ reason: 'SELF_INTERSECTING_PATH', feature: 'path', message: `the path folds back on itself at ${labels[i]} and ${labels[i + 1]}` });
    }
  }
  if (closed) {
    const out = tangentAt(occt, edges[edges.length - 1]!, true);
    const inn = tangentAt(occt, edges[0]!, false);
    if (dot(out, inn) < -0.999) {
      throw new KernelError({ reason: 'SELF_INTERSECTING_PATH', feature: 'path', message: `the path folds back on itself at ${labels[edges.length - 1]} and ${labels[0]}` });
    }
  }

  const wire = s.keep(occt.wire(edges));
  const record = recordOfWire(occt, s, wire, labels, kinds, radii, edges, vertices, start, cur);
  return { wire, record };
}

// ---- sweeps --------------------------------------------------------------------------------------

/** Where a face of a result came from. `loop` is 0 for the outer loop of a profile, k for hole k. */
type Source =
  | { kind: 'lat'; profile: number; loop: number; profileEdge: number; label: string; pathIndex: number }
  | { kind: 'cap'; profile: number; loop: number; which: 'start' | 'end' }
  | { kind: 'corner'; profile: number; loop: number; a: number; b: number; part: string };

const SWEEP_MODE = { fixed: 'fixed', follow: 'frenet', upright: 'fixedUp' } as const;

function sweepFail(message: string, reason: 'SWEEP_FAILED' | 'INVALID_RESULT' = 'SWEEP_FAILED'): KernelError {
  return new KernelError({ reason, feature: 'sweep', message });
}

/**
 * One loop of a profile, swept along the path. Returns the solid (owned by the scope) and the source of each of its
 * faces, by face position.
 */
function sweepLoop(
  kernel: Kernel,
  s: Scope,
  loop: BuiltLoop,
  ctx: { profile: number; loopIndex: number; labels: string[]; faceEdges: number[]; path: PathInput; spec: SweepSpec; reach: number; auxSpine?: Handle; up: Vec3 },
): { solid: Handle; sources: Source[][] } {
  const occt = kernel.occt;
  const { path, spec } = ctx;
  const mode = spec.twist !== undefined && spec.twist !== 0 ? 'auxiliary' : SWEEP_MODE[spec.orientation];
  const raw = occt.sweepWithHistory(loop.wire, path.wire, {
    mode,
    ...(spec.orientation === 'upright' ? { up: ctx.up } : {}),
    ...(mode === 'auxiliary' && ctx.auxSpine ? { auxSpine: ctx.auxSpine } : {}),
    transition: spec.corner === 'round' ? 'roundCorner' : 'rightCorner',
  });
  // Result: a solid, or a compound around one solid (the library's form varies with the profile).
  const isSolid = occt.shapeType(raw.result) === 'solid';
  let solid: Handle;
  let faceMap: (p: number) => number;
  if (isSolid) {
    solid = s.own(raw.result);
    faceMap = (p) => p;
  } else {
    const inner = occt.subShapes(raw.result, 'solid');
    if (inner.length !== 1) throw sweepFail(`the sweep gave ${inner.length} solids where one was expected`);
    solid = s.own(inner[0]!);
    const map = occt.indexedIn(solid, raw.result, 'face');
    faceMap = (p) => map[p] ?? -1;
  }
  const faces = occt.subShapes(solid, 'face').map((f) => s.own(f));
  const sources: Source[][] = faces.map(() => []);
  const base = { profile: ctx.profile, loop: ctx.loopIndex };

  // Lateral faces: the library's (spine edge, profile edge, faces) triples.
  const loopPositions = positionsIn(occt, s, loop.wire, loop.edges);
  const arr = raw.spineGeneratedIndexed;
  for (let i = 0; i < arr.length; ) {
    const spinePos = arr[i]!;
    const profPos = arr[i + 1]!;
    const count = arr[i + 2]!;
    if (i + 3 + count > arr.length) throw sweepFail('the sweep history is cut short');
    const pathIndex = path.record.positions.indexOf(spinePos);
    const j = loopPositions.indexOf(profPos);
    if (pathIndex >= 0 && j >= 0) {
      for (let g = 0; g < count; g++) {
        const p = faceMap(arr[i + 3 + g]!);
        if (p >= 0) sources[p]!.push({ kind: 'lat', ...base, profileEdge: ctx.faceEdges[j]!, label: ctx.labels[j]!, pathIndex });
      }
    }
    i += 3 + count;
  }
  for (const p of raw.firstShapeIndexed.map(faceMap)) if (p >= 0) sources[p]!.push({ kind: 'cap', ...base, which: 'start' });
  for (const p of raw.lastShapeIndexed.map(faceMap)) if (p >= 0) sources[p]!.push({ kind: 'cap', ...base, which: 'end' });

  // Round-corner faces: the faces with no lateral or cap source. Each belongs to the one path vertex within reach of it.
  const rec = path.record;
  faces.forEach((f, p) => {
    if (sources[p]!.length > 0) return;
    const c = occt.surfaceCenter(f);
    const near = rec.vertices.map((v, k) => ({ k, d: dist(c, v) })).filter((x) => x.d <= ctx.reach + 1e-6);
    if (near.length !== 1) return;
    const k = near[0]!.k;
    const surf = occt.surface(f);
    let part: string;
    if (surf.kind === 'plane') {
      const axis = cross(rec.endTangents[k]!, rec.startTangents[k + 1]!);
      if (norm(axis) < 1e-9) return;
      const sign = dot(occt.surfaceNormalAtCentre(f), unit(axis));
      if (Math.abs(sign) < 1e-9) return;
      part = sign > 0 ? 'plane:pos' : 'plane:neg';
    } else {
      part = 'band';
    }
    sources[p]!.push({ kind: 'corner', ...base, a: k, b: k + 1, part });
  });
  // A name used twice at one vertex cannot tell the faces apart: drop both.
  const seen = new Map<string, number[]>();
  faces.forEach((_f, p) => {
    for (const src of sources[p]!) {
      if (src.kind !== 'corner') continue;
      const key = `${src.a}|${src.part}|${src.loop}`;
      seen.set(key, [...(seen.get(key) ?? []), p]);
    }
  });
  for (const [, list] of seen) {
    if (list.length > 1) for (const p of list) sources[p] = sources[p]!.filter((x) => x.kind !== 'corner');
  }
  return { solid, sources };
}

/** Compose a boolean's history: a result face takes the sources of the input faces it came from. */
function composeCut(history: readonly HistoryMapping[], a: Source[][], b: Source[][], resultFaces: number): Source[][] {
  const out: Source[][] = Array.from({ length: resultFaces }, () => []);
  for (const m of history) {
    if (m.relation === 'deleted') continue;
    if (m.from.kind !== 'face') continue;
    const from = (m.from.input === 0 ? a : b)[m.from.index] ?? [];
    for (const to of m.to) if (to.kind === 'face' && to.index < resultFaces) out[to.index]!.push(...from);
  }
  return out;
}

/** The history and origins of a finished sweep, from the sources of its result faces. */
function namesOf(
  sources: Source[][],
  profileCount: number,
  profileEdges: number[][],
  pathCount: number,
  pathPositions: number[],
  pathLabels: string[],
  closed: boolean,
): { origins: { face: number; origin: string }[]; history: HistoryMapping[] } {
  const origins: { face: number; origin: string }[] = [];
  const mappings = new Map<string, HistoryMapping>();
  const relate = (relation: HistoryMapping['relation'], from: { input: number; kind: 'edge' | 'face'; index: number }, to: number) => {
    const key = `${relation}:${from.input}:${from.kind}:${from.index}`;
    const existing = mappings.get(key);
    const target: OutAddr = { kind: 'face', index: to };
    if (existing) existing.to.push(target);
    else mappings.set(key, { relation, from: { ...from, kind: from.kind }, to: [target] });
  };
  const prefixOf = (src: Source) => (profileCount > 1 ? `p${src.profile}:` : '') + (src.loop > 0 ? `hole${src.loop}:` : '');
  sources.forEach((list, face) => {
    if (list.length !== 1) return;
    const src = list[0]!;
    if (src.kind === 'lat') {
      origins.push({ face, origin: `${prefixOf(src)}lat:${src.label}/${pathLabels[src.pathIndex]}` });
      relate('generated', { input: src.profile, kind: 'edge', index: src.profileEdge }, face);
      relate('generated', { input: profileCount, kind: 'edge', index: pathPositions[src.pathIndex]! }, face);
    } else if (src.kind === 'cap') {
      origins.push({ face, origin: `${prefixOf(src)}cap:${src.which}` });
      relate(src.which === 'start' ? 'modified' : 'generated', { input: src.profile, kind: 'face', index: 0 }, face);
    } else {
      origins.push({ face, origin: `${prefixOf(src)}corner:${pathLabels[src.a]}+${pathLabels[src.b]}:${src.part}` });
      relate('generated', { input: profileCount, kind: 'edge', index: pathPositions[src.a]! }, face);
      relate('generated', { input: profileCount, kind: 'edge', index: pathPositions[src.b]! }, face);
    }
  });
  // Every input edge and profile face must have a relation, or the history is incomplete.
  const accounted = new Set([...mappings.values()].map((m) => `${m.from.input}:${m.from.kind}:${m.from.index}`));
  profileEdges.forEach((positions, i) => {
    for (const e of positions) {
      if (!accounted.has(`${i}:edge:${e}`)) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'history', message: `profile ${i} edge ${e} has no face after the sweep` });
    }
    // A sweep around a closed loop has no caps: the profile is where the loop starts and ends, and no face is left there.
    if (!closed && !accounted.has(`${i}:face:0`)) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'history', message: `profile ${i} has no cap after the sweep` });
  });
  for (let k = 0; k < pathCount; k++) {
    if (!accounted.has(`${profileCount}:edge:${pathPositions[k]}`)) {
      throw new KernelError({ reason: 'INVALID_RESULT', feature: 'history', message: `path edge ${pathLabels[k]} has no face after the sweep` });
    }
  }
  return { origins, history: [...mappings.values()] };
}

/**
 * Sweeps the profiles along the path. Holes are swept as their own solids and cut from the outer solid, so each hole's
 * faces keep their own names. Several profiles give a compound of solids, which must not overlap.
 */
export function sweepSolid(kernel: Kernel, profiles: readonly ProfileInput[], path: PathInput, spec: SweepSpec, s: Scope): SweepResult {
  const occt = kernel.occt;
  if (profiles.length === 0) throw invalid('sweep', 'a sweep needs at least one profile');
  if (!['fixed', 'follow', 'upright'].includes(spec.orientation)) throw invalid('sweep', `unknown orientation ${String(spec.orientation)}`);
  if (!['mitre', 'round'].includes(spec.corner)) throw invalid('sweep', `unknown corner mode ${String(spec.corner)}`);
  if (spec.up !== undefined && spec.orientation !== 'upright') throw invalid('sweep', '`up` applies to the upright orientation only');
  const up = spec.up !== undefined ? unitVec3('sweep', 'up', spec.up) : ([0, 0, 1] as Vec3);
  const twist = spec.twist === undefined ? 0 : finite('sweep', 'twist', spec.twist);
  const rec = path.record;
  if (twist !== 0) {
    if (spec.orientation !== 'fixed') throw invalid('sweep', 'a twist needs the fixed orientation');
    if (rec.kinds.length !== 1 || rec.kinds[0] !== 'line') {
      throw new KernelError({ reason: 'UNSUPPORTED_OPERATION', feature: 'sweep', message: 'a twist is supported along one straight path only' });
    }
  }
  if (spec.orientation === 'upright') {
    for (const t of [...rec.startTangents, ...rec.endTangents]) {
      if (Math.abs(dot(t, up)) > 1 - 1e-9) throw degenerate('sweep', 'the path runs along `up`, so an upright profile cannot follow it: choose another up direction');
    }
  }

  // Each profile must lie across the path's start, and must not contain the path's direction.
  const frames = profiles.map((p) => profileFrame(p.planar));
  profiles.forEach((p, i) => {
    checkProfile(p.planar, 'sweep');
    const f = frames[i]!;
    if (Math.abs(dot(f.n, sub(rec.start, f.o))) > 1e-6) {
      throw invalid('sweep', `profile ${i} is not on the path start: move it onto the path's first point`);
    }
    if (Math.abs(dot(f.n, rec.startTangents[0]!)) < 1e-6) {
      throw degenerate('sweep', `profile ${i} lies along the path, so the sweep has no volume`);
    }
  });
  // The profile's reach: the farthest a profile point is from the path start. A bend tighter than this folds the profile.
  let reach = 0;
  for (const p of profiles) {
    const f = profileFrame(p.planar);
    const pts: Vec3[] = [];
    for (const loop of [p.planar.outer, ...(p.planar.holes ?? [])]) {
      if (loop.kind === 'circle' || loop.kind === 'ellipse') {
        // An ellipse is bounded by its major-axis circle here (a sweep refuses ellipses in buildLoops anyway).
        const R = loop.kind === 'circle' ? loop.radius : loop.majorRadius;
        pts.push(f.to3(loop.center), f.to3([loop.center[0] + R, loop.center[1]]), f.to3([loop.center[0] - R, loop.center[1]]), f.to3([loop.center[0], loop.center[1] + R]), f.to3([loop.center[0], loop.center[1] - R]));
      } else {
        pts.push(f.to3(loop.start));
        for (const seg of loop.segments) {
          if (seg.kind === 'line' || seg.kind === 'arc') pts.push(f.to3(seg.to));
          else for (const q of seg.through) pts.push(f.to3(q));
        }
      }
    }
    for (const q of pts) reach = Math.max(reach, dist(q, rec.start));
  }
  rec.kinds.forEach((kind, k) => {
    if (kind === 'line') return;
    if (rec.radii[k]! <= reach) {
      throw new KernelError({
        reason: 'BEND_TOO_TIGHT',
        feature: 'sweep',
        message: `${rec.labels[k]} bends with radius ${rec.radii[k]!.toFixed(4)} mm, not more than the profile's reach of ${reach.toFixed(4)} mm`,
      });
    }
  });

  // A twist: a helix guide about the path, with one turn per 2*pi*length/twist.
  let auxSpine: Handle | undefined;
  if (twist !== 0) {
    const d = rec.startTangents[0]!;
    const pitch = (2 * Math.PI * rec.length) / Math.abs(twist);
    auxSpine = s.own(occt.helix(rec.start, d, pitch, rec.length, Math.max(reach, MIN_LENGTH), twist < 0));
  }

  const profileEdges = profiles.map((p) => p.segments.map((x) => x.edge));
  const labelsAll = profiles.map((p) => profileLabels(p.planar));
  const bodies: { solid: Handle; sources: Source[][] }[] = [];
  profiles.forEach((p, i) => {
    const loops = buildLoops(occt, s, p.planar);
    // Construction edges of each loop: the labels and face positions follow the same order.
    let offset = 0;
    const loopLabels = loops.map((l) => {
      const out = labelsAll[i]!.slice(offset, offset + l.edges.length);
      offset += l.edges.length;
      return out;
    });
    const loopFaceEdges: number[][] = [];
    offset = 0;
    loops.forEach((l) => {
      loopFaceEdges.push(p.segments.slice(offset, offset + l.edges.length).map((x) => x.edge));
      offset += l.edges.length;
    });
    const common = { profile: i, reach, path, spec, up, ...(auxSpine ? { auxSpine } : {}) };
    const outer = sweepLoop(kernel, s, loops[0]!, { ...common, loopIndex: 0, labels: loopLabels[0]!, faceEdges: loopFaceEdges[0]! });
    let body = outer.solid;
    let sources = outer.sources;
    for (let h = 1; h < loops.length; h++) {
      const hole = sweepLoop(kernel, s, loops[h]!, { ...common, loopIndex: h, labels: loopLabels[h]!, faceEdges: loopFaceEdges[h]! });
      const cut = kernel.boolean('cut', body, hole.solid, s, false);
      sources = composeCut(cut.history, sources, hole.sources, occt.subShapeCount(cut.body, 'face'));
      body = cut.body;
    }
    bodies.push({ solid: body, sources });
  });

  // Several profiles: they must not touch, and they form one compound.
  let finalBody: Handle;
  let allSources: Source[][];
  if (bodies.length === 1) {
    finalBody = bodies[0]!.solid;
    allSources = bodies[0]!.sources;
  } else {
    for (let a = 0; a < bodies.length; a++) {
      for (let b = a + 1; b < bodies.length; b++) {
        if (occt.distance(bodies[a]!.solid, bodies[b]!.solid) < 1e-6) {
          throw new KernelError({ reason: 'OVERLAPPING_PROFILES', feature: 'sweep', message: `profiles ${a} and ${b} overlap or touch along the path: sweep them separately and join them` });
        }
      }
    }
    const compound = s.own(occt.compound(bodies.map((b) => b.solid)));
    finalBody = compound;
    allSources = Array.from({ length: occt.subShapeCount(compound, 'face') }, () => []);
    for (const b of bodies) {
      const map = occt.indexedIn(compound, b.solid, 'face');
      b.sources.forEach((list, p) => {
        const q = map[p] ?? -1;
        if (q >= 0) allSources[q] = list;
      });
    }
  }

  // The result must be one closed valid solid per profile, with volume.
  const solids = occt.subShapeCount(finalBody, 'solid');
  if (solids !== profiles.length) throw sweepFail(`the sweep gave ${solids} solids, expected ${profiles.length}`, 'INVALID_RESULT');
  if (!occt.isValid(finalBody)) throw sweepFail('the swept solid fails validity', 'INVALID_RESULT');
  // The wall of an ellipse goes all the way round and meets itself along its seam: that edge has one face, and is no gap.
  const ellipses = new Set(profiles.flatMap((p) => [p.planar.outer, ...(p.planar.holes ?? [])].flatMap((loop) => (loop.kind === 'ellipse' ? [loop.label] : []))));
  const isSeam = (f: number): boolean => ellipses.size > 0 && (allSources[f] ?? []).some((x) => x.kind === 'lat' && ellipses.has(x.label));
  if (!occt.edgeFaces(finalBody).every((f) => f.length === 2 || (f.length === 1 && isSeam(f[0]!)))) throw sweepFail('the swept solid is open: an edge has no second face', 'INVALID_RESULT');
  if (!(occt.volume(finalBody) > MIN_VOLUME)) throw sweepFail('the swept solid has no volume', 'INVALID_RESULT');

  // A path of body edges names its edges by their index in the body: the history's path input is the body (input `profiles`).
  const pathEdges = rec.edgeChain ? rec.edgeChain.source : rec.positions;
  const named = namesOf(allSources, profiles.length, profileEdges, rec.labels.length, pathEdges, rec.labels, rec.edgeChain?.closed ?? false);
  return { body: s.keep(finalBody), history: named.history, origins: named.origins };
}

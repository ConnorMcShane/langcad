/**
 * Paths from the edges of a body (P7-06). The chosen edges of a body become one ordered wire: their end points decide the
 * order and the direction of each edge, and the wire is open (a chain with two ends) or closed (a loop). Edges that do not
 * form one chain are refused in words: a point where three or more meet, two runs that do not join, and a whole circle
 * (which closes on itself and cannot join others).
 *
 * A sweep on such a path chooses where it starts from the profile: an open chain starts at whichever end the profile covers
 * (a profile on neither end is refused, a sweep cannot start in the middle of a path), and a closed loop starts at the vertex
 * the profile covers. The record keeps, for each edge in chain order, its index in the body (`source`), its direction
 * (`reversed`) and whether the chain closes, so the history names the body's edges and the sweep rebuilds the wire.
 */
import { KernelError } from './errors.js';
import type { Handle, OcctAdapter } from './occt/adapter.js';
import type { Scope } from './kernel.js';
import type { PathRecord } from './sweep.js';
import type { PlanarProfile, Vec3 } from './types.js';
import { POINT_TOL, vec3 } from './validate.js';

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dotV = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** A unit vector; a zero vector stays zero (a degenerate tangent is reported by the caller's checks). */
function unitVec3Safe(a: Vec3): Vec3 {
  const n = Math.hypot(a[0], a[1], a[2]);
  return n === 0 ? [0, 0, 0] : [a[0] / n, a[1] / n, a[2] / n];
}

/** Two edge ends meet when they are this close (mm). Looser than the sketch join, since body vertices carry kernel tolerance. */
const JOIN_TOL = 1e-5;

export interface EdgeMember {
  /** Index of the edge in the body (the order of the body's edge list). */
  readonly body: number;
  readonly handle: Handle;
  /** The curve's first and last points (parameter order, not the chain's direction). */
  readonly first: Vec3;
  readonly last: Vec3;
}

export interface EdgeChain {
  /** The members in chain order. */
  readonly order: readonly EdgeMember[];
  /** Per chain edge: true when the chain runs against the edge's own direction. */
  readonly reversed: readonly boolean[];
  readonly closed: boolean;
}

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const fmt = (p: Vec3): string => `(${p.map((x) => x.toFixed(3)).join(', ')})`;

/** A refusal: the detail (which point, which runs) and the advice, both in the likely cause the user is shown. */
function refuse(detail: string, advice: string): KernelError {
  return new KernelError({ reason: 'EDGES_NOT_CHAIN', feature: 'path', message: detail, likelyCause: `${detail[0]!.toUpperCase()}${detail.slice(1)}. ${advice}` });
}

/**
 * The members in chain order, with each edge's direction. Refused in words when the edges do not form one chain. For a loop
 * the walk starts at the first picked edge's first point; for an open chain it starts at the first chain end in pick order.
 */
export function orderEdges(members: readonly EdgeMember[]): EdgeChain {
  if (members.length === 0) throw refuse('no edges are picked', 'Pick the edges of the path, one or more.');
  const seen = new Set<number>();
  for (const m of members) {
    if (seen.has(m.body)) throw refuse(`edge ${m.body + 1} is picked twice`, 'Each edge can be picked once. Remove the repeated edge.');
    seen.add(m.body);
    if (dist(m.first, m.last) <= JOIN_TOL) {
      throw refuse(`edge ${m.body + 1} closes on itself (a whole circle)`, 'A whole circle is a closed path by itself and cannot join other edges. Pick arcs, or a sweep of its own.');
    }
  }
  const verts: Vec3[] = [];
  const inc: { edge: number; end: 0 | 1 }[][] = [];
  const vid = (p: Vec3): number => {
    const i = verts.findIndex((q) => dist(q, p) <= JOIN_TOL);
    if (i >= 0) return i;
    verts.push(p);
    inc.push([]);
    return verts.length - 1;
  };
  const ends: [number, number][] = members.map((m, i) => {
    const a = vid(m.first);
    const b = vid(m.last);
    inc[a]!.push({ edge: i, end: 0 });
    inc[b]!.push({ edge: i, end: 1 });
    return [a, b];
  });
  for (let v = 0; v < verts.length; v++) {
    if (inc[v]!.length > 2) {
      throw refuse(`three or more edges meet at ${fmt(verts[v]!)}`, 'A path can pass through a point only once. Pick edges that meet two at a time, or pick one run of them.');
    }
  }
  // Runs of edges: the picked edges must be one connected run.
  const runs = componentsOf(members.length, ends, inc);
  if (runs > 1) {
    throw refuse(`the picked edges fall into ${runs} separate runs`, 'A sweep path is one chain of edges that join end to end. Pick the edges of one run, or sweep each run separately.');
  }
  const closed = inc.every((list) => list.length === 2);
  let startV: number;
  if (closed) {
    startV = ends[0]![0];
  } else {
    const first = ends.flatMap(([a, b]) => [a, b]).find((v) => inc[v]!.length === 1);
    if (first === undefined) throw refuse('the edges have no open end', 'Pick the edges of one chain.');
    startV = first;
  }
  const order: EdgeMember[] = [];
  const reversed: boolean[] = [];
  const used = new Set<number>();
  let v = startV;
  for (let step = 0; step < members.length; step++) {
    const cand = inc[v]!.find((x) => !used.has(x.edge));
    if (!cand) break;
    used.add(cand.edge);
    order.push(members[cand.edge]!);
    reversed.push(cand.end === 1);
    v = ends[cand.edge]![cand.end === 0 ? 1 : 0];
  }
  if (order.length !== members.length) throw refuse('the edges do not run one after another', 'Pick the edges of one chain.');
  return { order, reversed, closed };
}

/** The number of connected runs among the edges, joined at shared vertices. */
function componentsOf(n: number, ends: readonly [number, number][], inc: readonly { edge: number }[][]): number {
  const done = new Set<number>();
  let runs = 0;
  for (let i = 0; i < n; i++) {
    if (done.has(i)) continue;
    runs++;
    const stack = [i];
    done.add(i);
    while (stack.length > 0) {
      const e = stack.pop()!;
      for (const v of ends[e]!) for (const x of inc[v]!) if (!done.has(x.edge)) { done.add(x.edge); stack.push(x.edge); }
    }
  }
  return runs;
}

/** The end points of a body edge, in parameter order, from the adapter. */
export function membersOf(occt: OcctAdapter, s: Scope, body: Handle, indices: readonly number[]): EdgeMember[] {
  const all = occt.subShapes(body, 'edge').map((e) => s.own(e));
  const out: EdgeMember[] = [];
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= all.length) {
      throw new KernelError({ reason: 'INVALID_INPUT', feature: 'path', message: `edge ${index} is not an edge of this body`, likelyCause: 'The body changed since the edges were picked. Pick them again.' });
    }
    const h = all[index]!;
    const r = occt.curveRange(h);
    out.push({ body: index, handle: h, first: occt.curvePoint(h, r.first), last: occt.curvePoint(h, r.last) });
  }
  return out;
}

/** The tangent of an edge in its own parameter direction, at its start or its end (unit). */
function tangentOf(occt: OcctAdapter, edge: Handle, atEnd: boolean): Vec3 {
  const r = occt.curveRange(edge);
  const step = (r.last - r.first) * 1e-5;
  const t0 = atEnd ? r.last : r.first;
  const t1 = atEnd ? r.last - step : r.first + step;
  const p0 = occt.curvePoint(edge, t0);
  const p1 = occt.curvePoint(edge, t1);
  const d = atEnd ? sub(p0, p1) : sub(p1, p0);
  return unitVec3Safe(d);
}

/** The smallest radius of curvature of an edge, sampled (Infinity for a straight edge). */
function radiusOf(occt: OcctAdapter, edge: Handle, kind: PathRecord['kinds'][number]): number {
  if (kind === 'line') return Infinity;
  const curve = occt.curve(edge);
  if (curve.kind === 'circle' && curve.radius !== undefined) return curve.radius;
  const r = occt.curveRange(edge);
  const pts: Vec3[] = [];
  for (let i = 0; i <= 16; i++) pts.push(occt.curvePoint(edge, r.first + ((r.last - r.first) * i) / 16));
  let best = Infinity;
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const c = pts[i + 1]!;
    const k = Math.hypot(...cross(sub(b, a), sub(c, a)));
    if (k < POINT_TOL) continue;
    best = Math.min(best, (dist(a, b) * dist(b, c) * dist(c, a)) / (2 * k));
  }
  return best;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * The path wire of an ordered chain, owned by the scope, with its record. Positions are the wire's own edge positions, so the
 * sweep's history maps to the wire; `source` is each edge's index in the body.
 */
export function wireOfChain(occt: OcctAdapter, s: Scope, chain: EdgeChain, keep: boolean): { wire: Handle; record: PathRecord } {
  const handles = chain.order.map((m) => m.handle);
  const built = occt.wire(handles);
  const wire = keep ? s.keep(built) : s.own(built);
  const wireEdges = occt.subShapes(wire, 'edge').map((e) => s.own(e));
  const used = new Set<number>();
  const positions = handles.map((h) => {
    const mid = occt.curveMidpoint(h);
    const j = wireEdges.findIndex((e, idx) => !used.has(idx) && dist(occt.curveMidpoint(e), mid) < 1e-6);
    if (j < 0) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'path', message: 'a picked edge has no match in its wire', likelyCause: 'The edges could not be joined into one wire. Pick them again.' });
    used.add(j);
    return j;
  });
  const kinds: PathRecord['kinds'] = handles.map((h) => {
    const t = occt.curve(h).kind;
    return t === 'line' ? 'line' : t === 'circle' ? 'arc' : 'spline';
  });
  const fwdStart = handles.map((h) => tangentOf(occt, h, false));
  const fwdEnd = handles.map((h) => tangentOf(occt, h, true));
  const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
  const startTangents = chain.reversed.map((r, k) => (r ? neg(fwdEnd[k]!) : fwdStart[k]!));
  const endTangents = chain.reversed.map((r, k) => (r ? neg(fwdStart[k]!) : fwdEnd[k]!));
  const endOf = (k: number): Vec3 => {
    const h = handles[k]!;
    const r = occt.curveRange(h);
    return occt.curvePoint(h, chain.reversed[k] ? r.first : r.last);
  };
  const startOf = (k: number): Vec3 => {
    const h = handles[k]!;
    const r = occt.curveRange(h);
    return occt.curvePoint(h, chain.reversed[k] ? r.last : r.first);
  };
  const vertices: Vec3[] = [];
  for (let k = 0; k + 1 < handles.length; k++) vertices.push(endOf(k));
  const labels = handles.map((_h, k) => `c${k}`);
  const record: PathRecord = {
    labels,
    positions,
    kinds,
    radii: handles.map((h, k) => radiusOf(occt, h, kinds[k]!)),
    startTangents,
    endTangents,
    vertices,
    start: startOf(0),
    end: endOf(handles.length - 1),
    length: handles.reduce((acc, h) => acc + occt.length(h), 0),
    edgeChain: { source: chain.order.map((m) => m.body), reversed: [...chain.reversed], closed: chain.closed },
  };
  return { wire, record };
}

/**
 * The chain of a path token rebuilt to start where the profile sits: a closed loop starts at a vertex the profile covers, an
 * open chain at whichever end it covers. Refused in words when the profile covers neither. Returns the wire and record owned
 * by the scope.
 */
export function fitChainToProfile(occt: OcctAdapter, s: Scope, wire: Handle, record: PathRecord, profile: PlanarProfile): { wire: Handle; record: PathRecord } {
  const ec = record.edgeChain;
  if (!ec) return { wire, record };
  const wireEdges = occt.subShapes(wire, 'edge');
  const members: EdgeMember[] = ec.source.map((body, k) => {
    const h = s.own(wireEdges[record.positions[k]!]!);
    const r = occt.curveRange(h);
    return { body, handle: h, first: occt.curvePoint(h, r.first), last: occt.curvePoint(h, r.last) };
  });
  const cover = coverageOf(profile);
  const chainOf = (order: number[], flip: boolean): EdgeChain => ({
    order: order.map((k) => members[k]!),
    reversed: order.map((k) => (flip ? !ec.reversed[k]! : ec.reversed[k]!)),
    closed: ec.closed,
  });
  const n = members.length;
  const candidates: { start: Vec3; chain: EdgeChain }[] = [];
  const forward = Array.from({ length: n }, (_, k) => k);
  if (ec.closed) {
    for (let k = 0; k < n; k++) {
      const rot = [...forward.slice(k), ...forward.slice(0, k)];
      const c = chainOf(rot, false);
      candidates.push({ start: startPointOf(c, 0), chain: c });
    }
  } else {
    candidates.push({ start: startPointOf(chainOf(forward, false), 0), chain: chainOf(forward, false) });
    const back = [...forward].reverse();
    candidates.push({ start: startPointOf(chainOf(back, true), 0), chain: chainOf(back, true) });
  }
  const hit = candidates.find((c) => cover(c.start));
  if (!hit) {
    const where = ec.closed
      ? 'the profile does not lie on a vertex of the loop. Put the profile over a corner of the path.'
      : 'the profile is not on an end of the path. A sweep starts at one end of an open path, so put the profile on an end, or pick a closed loop.';
    throw new KernelError({ reason: 'PROFILE_OFF_PATH', feature: 'sweep', message: `the profile is not on the path start (${where})`, likelyCause: where });
  }
  return wireOfChain(occt, s, hit.chain, false);
}

function startPointOf(c: EdgeChain, k: number): Vec3 {
  const m = c.order[k]!;
  return c.reversed[k] ? m.last : m.first;
}

/**
 * Whether a point lies in the profile's plane and on its outer loop or inside it (the region covers the point). Arcs and
 * splines are sampled; the tolerance is the sketch's (1e-6 mm on the boundary).
 */
export function coverageOf(profile: PlanarProfile): (p: Vec3) => boolean {
  const o = vec3('sweep', 'frame.origin', profile.frame.origin);
  const n = unitVec3Safe(vec3('sweep', 'frame.normal', profile.frame.normal));
  const xRaw = vec3('sweep', 'frame.xDir', profile.frame.xDir);
  const xp: Vec3 = sub(xRaw, scale(n, dotV(xRaw, n)));
  const x = unitVec3Safe(xp);
  const y = cross(n, x);
  const toLocal = (p: Vec3): [number, number, number] => {
    const d = sub(p, o);
    return [dotV(d, x), dotV(d, y), dotV(d, n)];
  };
  const poly = loopPolygon(profile.outer, 32);
  const circleOuter = profile.outer.kind === 'circle' ? profile.outer : undefined;
  return (p: Vec3): boolean => {
    const [u, v, w] = toLocal(p);
    if (Math.abs(w) > 1e-6) return false;
    if (circleOuter) {
      return Math.hypot(u - circleOuter.center[0], v - circleOuter.center[1]) <= circleOuter.radius + 1e-6;
    }
    return insidePolygon(poly, u, v) || distanceToPolygon(poly, u, v) <= 1e-6;
  };
}

function scale(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k];
}

type Loop = PlanarProfile['outer'];

/** The outer loop as a 2D polygon (plane coordinates): lines by their ends, arcs and splines sampled. */
function loopPolygon(loop: Loop, samples: number): [number, number][] {
  if (loop.kind === 'circle') {
    const out: [number, number][] = [];
    for (let i = 0; i < samples * 2; i++) {
      const a = (2 * Math.PI * i) / (samples * 2);
      out.push([loop.center[0] + loop.radius * Math.cos(a), loop.center[1] + loop.radius * Math.sin(a)]);
    }
    return out;
  }
  if (loop.kind === 'ellipse') {
    const [ux, uy] = [Math.cos(loop.rotation), Math.sin(loop.rotation)];
    return Array.from({ length: samples * 2 }, (_, i) => {
      const t = (Math.PI * i) / samples;
      const [x, y] = [loop.majorRadius * Math.cos(t), loop.minorRadius * Math.sin(t)];
      return [loop.center[0] + x * ux - y * uy, loop.center[1] + x * uy + y * ux];
    });
  }
  const out: [number, number][] = [[loop.start[0], loop.start[1]]];
  let cur: [number, number] = [loop.start[0], loop.start[1]];
  for (const seg of loop.segments) {
    if (seg.kind === 'line') {
      out.push([seg.to[0], seg.to[1]]);
      cur = [seg.to[0], seg.to[1]];
    } else if (seg.kind === 'arc') {
      const c = circleThrough(cur, [seg.via[0], seg.via[1]], [seg.to[0], seg.to[1]]);
      if (c) {
        const a0 = Math.atan2(cur[1] - c[1], cur[0] - c[0]);
        const am = Math.atan2(seg.via[1] - c[1], seg.via[0] - c[0]);
        const a1 = Math.atan2(seg.to[1] - c[1], seg.to[0] - c[0]);
        const r = Math.hypot(cur[0] - c[0], cur[1] - c[1]);
        const dir = unwrapDirection(a0, am, a1);
        for (let i = 1; i <= samples; i++) {
          const a = a0 + (dir * i) / samples;
          out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
        }
      } else {
        out.push([seg.to[0], seg.to[1]]);
      }
      cur = [seg.to[0], seg.to[1]];
    } else {
      for (const q of seg.through) out.push([q[0], q[1]]);
      const last = seg.through[seg.through.length - 1];
      if (last) cur = [last[0], last[1]];
    }
  }
  return out;
}

/** The sweep (signed, in radians) from a0 to a1 that passes through am. */
function unwrapDirection(a0: number, am: number, a1: number): number {
  const tau = 2 * Math.PI;
  const norm = (x: number) => ((x % tau) + tau) % tau;
  const ccw = norm(a1 - a0);
  const viaCcw = norm(am - a0) <= ccw;
  return viaCcw ? ccw : ccw - tau;
}

/** The centre of the circle through three points, or undefined when they are collinear. */
function circleThrough(a: [number, number], b: [number, number], c: [number, number]): [number, number] | undefined {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return undefined;
  const a2 = a[0] * a[0] + a[1] * a[1];
  const b2 = b[0] * b[0] + b[1] * b[1];
  const c2 = c[0] * c[0] + c[1] * c[1];
  return [(a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d];
}

function insidePolygon(poly: readonly [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i]!;
    const [bx, by] = poly[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function distanceToPolygon(poly: readonly [number, number][], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i]!;
    const [bx, by] = poly[j]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

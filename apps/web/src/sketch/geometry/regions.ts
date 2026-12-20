/**
 * Closed regions of a sketch, for shading. A region is a simple closed loop of
 * non-construction curves (lines and arcs joined end to end, or a full circle),
 * with loops nested inside it as holes.
 *
 * Limitation: curves that cross each other without shared end points do not
 * form loops here, so only simple loops are shaded.
 */
import { sampleCurve, type Curve } from './curves';
import type { ResolvedCurve, ResolvedSketch } from './resolve';
import { dist, type Vec2 } from './vec2';
import { sampleSpline } from './spline';

export interface SketchRegion {
  /** Stable key: the sorted entity ids of the outer loop. */
  readonly key: string;
  /** Outer boundary, counter-clockwise. */
  readonly outer: readonly Vec2[];
  /** Holes, clockwise. */
  readonly holes: readonly (readonly Vec2[])[];
  /** Entity ids of the outer boundary. */
  readonly entityIds: readonly string[];
}

const KEY_SCALE = 1e6;

function keyOf(p: Vec2): string {
  return `${Math.round(p.x * KEY_SCALE)},${Math.round(p.y * KEY_SCALE)}`;
}

interface Loop {
  readonly entityIds: string[];
  readonly points: Vec2[];
  readonly area: number;
}

interface Edge {
  readonly entityId: string;
  readonly from: string;
  readonly to: string;
  readonly fromPoint: Vec2;
  readonly samples: readonly Vec2[];
}

export function findRegions(sketch: ResolvedSketch): SketchRegion[] {
  const loops: Loop[] = [];
  const open: ResolvedCurve[] = [];
  for (const rc of sketch.curves) {
    if (rc.construction) continue;
    if (rc.curve.kind === 'circle') {
      const pts = sampleCurve(rc.curve, sagittaFor(rc.curve));
      loops.push(loopOf([rc.entityId], pts));
    } else {
      open.push(rc);
    }
  }
  const edges = [...open.map(edgeOf).filter((e): e is Edge => e !== null), ...sketch.splines.map(edgeOfSpline).filter((e): e is Edge => e !== null), ...sketch.texts.flatMap(text => text.contours.map((samples, i) => edgeOfText(`${text.entityId}:${i}`, samples)).filter((e): e is Edge => e !== null))];
  for (const component of chainComponents(edges)) {
    loops.push(...simpleLoopsOf(component));
  }
  return nestRegions(loops);
}

function edgeOfText(entityId: string, samples: readonly Vec2[]): Edge | null {
  const first = samples[0], last = samples[samples.length - 1];
  return first && last ? { entityId, from: keyOf(first), to: keyOf(last), fromPoint: first, samples } : null;
}

function edgeOfSpline(spline: ResolvedSketch['splines'][number]): Edge | null {
  if (spline.points.length < 2) return null;
  const samples = sampleSpline(spline.points);
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (!first || !last) return null;
  return { entityId: spline.entityId, from: keyOf(first), to: keyOf(last), fromPoint: first, samples };
}

function sagittaFor(curve: Curve): number {
  // Shading only needs a smooth outline, so a coarser tolerance than the drawn curve is fine.
  return curve.kind === 'line' ? 0.05 : 0.02;
}

function edgeOf(rc: ResolvedCurve): Edge | null {
  const c = rc.curve;
  if (c.kind === 'line') {
    return { entityId: rc.entityId, from: keyOf(c.a), to: keyOf(c.b), fromPoint: c.a, samples: [c.a, c.b] };
  }
  if (c.kind === 'arc') {
    const samples = sampleCurve(c, sagittaFor(c));
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (!first || !last) return null;
    return { entityId: rc.entityId, from: keyOf(first), to: keyOf(last), fromPoint: first, samples };
  }
  return null;
}

/** Groups edges into connected components by shared end points. */
function chainComponents(edges: Edge[]): Edge[][] {
  const adjacency = new Map<string, number[]>();
  edges.forEach((e, i) => {
    for (const k of [e.from, e.to]) {
      const list = adjacency.get(k);
      if (list) list.push(i);
      else adjacency.set(k, [i]);
    }
  });
  const seen = new Array<boolean>(edges.length).fill(false);
  const components: Edge[][] = [];
  for (let i = 0; i < edges.length; i++) {
    if (seen[i]) continue;
    const comp: Edge[] = [];
    const stack = [i];
    seen[i] = true;
    while (stack.length) {
      const cur = stack.pop()!;
      const e = edges[cur]!;
      comp.push(e);
      for (const k of [e.from, e.to]) {
        for (const j of adjacency.get(k) ?? []) {
          if (!seen[j]) {
            seen[j] = true;
            stack.push(j);
          }
        }
      }
    }
    components.push(comp);
  }
  return components;
}

/** A component is one loop when every node has exactly two edges. */
function simpleLoopsOf(component: Edge[]): Loop[] {
  const degree = new Map<string, number>();
  for (const e of component) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }
  for (const d of degree.values()) if (d !== 2) return [];
  const byNode = new Map<string, Edge[]>();
  for (const e of component) {
    for (const k of [e.from, e.to]) {
      const list = byNode.get(k);
      if (list) list.push(e);
      else byNode.set(k, [e]);
    }
  }
  const used = new Set<string>();
  const start = component[0]!;
  const ids: string[] = [];
  const points: Vec2[] = [];
  let node = start.from;
  let edge: Edge | undefined = start;
  while (edge && !used.has(edge.entityId)) {
    used.add(edge.entityId);
    ids.push(edge.entityId);
    const forward = edge.from === node;
    const samples = forward ? edge.samples : [...edge.samples].reverse();
    for (let i = 0; i < samples.length - 1; i++) points.push(samples[i]!);
    node = forward ? edge.to : edge.from;
    edge = (byNode.get(node) ?? []).find((e) => !used.has(e.entityId));
  }
  if (used.size !== component.length) return [];
  return [loopOf(ids, points)];
}

function loopOf(entityIds: string[], points: Vec2[]): Loop {
  const area = signedArea(points);
  // Outer boundaries are stored counter-clockwise, holes clockwise, by construction below.
  return { entityIds: [...entityIds].sort(), points: area < 0 ? [...points].reverse() : points, area: Math.abs(area) };
}

export function signedArea(points: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Point-in-polygon by ray casting. Points exactly on the boundary may go either way. */
export function pointInPolygon(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function nestRegions(loops: Loop[]): SketchRegion[] {
  // Depth = number of other loops that contain this one. Even depth is solid, odd depth is a hole.
  const containers = loops.map((inner, i) =>
    loops
      .map((outer, j) => ({ outer, j }))
      .filter(({ outer, j }) => j !== i && outer.area > inner.area && pointInPolygon(inner.points[0]!, outer.points))
      .map(({ j }) => j),
  );
  const regions: SketchRegion[] = [];
  const holesOf = new Map<number, number[]>();
  loops.forEach((_loop, i) => {
    const depth = containers[i]!.length;
    if (depth % 2 === 1) {
      // The parent is the innermost container: the one with the smallest area.
      const parent = [...containers[i]!].sort((a, b) => loops[a]!.area - loops[b]!.area)[0];
      if (parent !== undefined) holesOf.set(parent, [...(holesOf.get(parent) ?? []), i]);
    }
  });
  loops.forEach((loop, i) => {
    if (containers[i]!.length % 2 !== 0) return;
    const holes = (holesOf.get(i) ?? []).map((h) => reversedIfNeeded(loops[h]!.points, false));
    regions.push({
      key: loop.entityIds.join('|'),
      outer: reversedIfNeeded(loop.points, true),
      holes,
      entityIds: loop.entityIds,
    });
  });
  return regions;
}

function reversedIfNeeded(points: readonly Vec2[], ccw: boolean): Vec2[] {
  const a = signedArea(points);
  const isCcw = a > 0;
  return isCcw === ccw ? [...points] : [...points].reverse();
}

/** Length of the closed polygon, for tests and tie-breaks. */
export function perimeter(points: readonly Vec2[]): number {
  let total = 0;
  for (let i = 0; i < points.length; i++) total += dist(points[i]!, points[(i + 1) % points.length]!);
  return total;
}

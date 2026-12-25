// What a finished sketch looks like in the 3D view and how a click finds its region (P3-08). Pure: no React, no THREE.
//
// A finished sketch is drawn as its curves in its plane, and each closed region is shaded. The regions come from the
// document's own profile detection (SketchOutput.regions), so a region picked here is the same profile an extrude uses:
// its key and its outer and hole entity ids are what ProfileRef stores.

import { isTextPiece, materialRegions, type DetectedRegion, type PlaneFrame, type SketchOutput } from '@cad/document';
import type { Id, SketchEntity } from '../sketch/model/types';
import { resolveSketch } from '../sketch/geometry/resolve';
import { sampleCurve } from '../sketch/geometry/curves';
import type { Vec2 } from '../sketch/geometry/vec2';
import { separatePoints } from '../sketch-points/separate-points';

export type Vec3 = readonly [number, number, number];

/** A region of a finished sketch, in plane-local millimetres. `key` is the document's region key. */
export interface DisplayRegion {
  readonly key: string;
  readonly sketchId: Id;
  /** The outer loop's entity ids and each hole's, exactly as ProfileRef stores them. */
  readonly outerIds: readonly Id[];
  readonly holeIds: readonly (readonly Id[])[];
  readonly outer: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
  /** Area in mm², outer minus holes, as the document reports it. */
  readonly area: number;
}

/** A point entity of a finished sketch (not construction), at its solved position in plane-local millimetres. */
export interface DisplayPoint {
  readonly id: Id;
  readonly x: number;
  readonly y: number;
}

export interface DisplaySketch {
  readonly sketchId: Id;
  readonly name: string;
  readonly frame: { readonly origin: Vec3; readonly x: Vec3; readonly y: Vec3; readonly normal: Vec3 };
  /** Every visible curve as a polyline in plane-local millimetres (construction geometry is left out). */
  readonly curves: readonly (readonly Vec2[])[];
  /** The sketch entity of each curve in `curves`, in the same order (a click on a curve picks its entity). */
  readonly curveIds: readonly Id[];
  readonly regions: readonly DisplayRegion[];
  /** The separate point entities a hole can be drilled at (not the end points of a curve), in entity order. */
  readonly points: readonly DisplayPoint[];
}

type LoopPieceCurve = DetectedRegion['outer']['pieces'][number]['curve'];

/** A loop piece sampled into plane-local points, in traversal order. */
function samplePiece(c: LoopPieceCurve): Vec2[] {
  switch (c.kind) {
    case 'line':
      return [{ x: c.start[0], y: c.start[1] }, { x: c.end[0], y: c.end[1] }];
    case 'arc': {
      const n = Math.max(4, Math.ceil(Math.abs(c.sweep) / (Math.PI / 24)));
      const out: Vec2[] = [];
      for (let i = 0; i <= n; i++) {
        const a = c.startAngle + (c.sweep * i) / n;
        out.push({ x: c.center[0] + c.radius * Math.cos(a), y: c.center[1] + c.radius * Math.sin(a) });
      }
      return out;
    }
    case 'circle': {
      const n = 64;
      const out: Vec2[] = [];
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n;
        out.push({ x: c.center[0] + c.radius * Math.cos(a), y: c.center[1] + c.radius * Math.sin(a) });
      }
      return out;
    }
    case 'ellipse': {
      // P8-07: the outline of an ellipse, from the major-axis end, turning with its rotation.
      const n = 96;
      const out: Vec2[] = [];
      const cr = Math.cos(c.rotation);
      const sr = Math.sin(c.rotation);
      for (let i = 0; i < n; i++) {
        const t = (2 * Math.PI * i) / n;
        const x = c.majorRadius * Math.cos(t);
        const y = c.minorRadius * Math.sin(t);
        out.push({ x: c.center[0] + x * cr - y * sr, y: c.center[1] + x * sr + y * cr });
      }
      return out;
    }
    case 'spline':
      return c.points.map(([x, y]) => ({ x, y }));
  }
}

/** A closed loop as a polygon: its pieces, joined, with a repeated joint point removed. */
function loopPolygon(pieces: DetectedRegion['outer']['pieces']): Vec2[] {
  const out: Vec2[] = [];
  for (const piece of pieces) {
    for (const p of samplePiece(piece.curve)) {
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - p.x) < 1e-9 && Math.abs(last.y - p.y) < 1e-9) continue;
      out.push(p);
    }
  }
  if (out.length > 1) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) out.pop();
  }
  return out;
}

export function frameVectors(frame: PlaneFrame): DisplaySketch['frame'] {
  const n = frame.normal;
  const x = frame.xDir;
  // y = normal x x, so x, y and the normal are right-handed, as the sketch plane is.
  const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  return { origin: frame.origin, x, y, normal: n };
}

/** Builds the display of a finished sketch from its entities (solved and written back) and its document output. */
export function buildDisplaySketch(input: { sketchId: Id; name: string; entities: readonly SketchEntity[]; output: SketchOutput }): DisplaySketch {
  const { sketchId, name, entities, output } = input;
  const resolved = resolveSketch(entities);
  const curves: Vec2[][] = [];
  const curveIds: Id[] = [];
  for (const rc of resolved.curves) {
    if (rc.construction) continue;
    curves.push(sampleCurve(rc.curve, 0.05));
    curveIds.push(rc.entityId);
  }
  // The regions are the document's. Their loops are plane-local, so they need no resolving here.
  const regions: DisplayRegion[] = output.regions.map((r) => ({
    key: r.key,
    sketchId,
    outerIds: [...r.outer.entities],
    holeIds: r.holes.map((h) => [...h.entities]),
    outer: loopPolygon(r.outer.pieces),
    holes: r.holes.map((h) => loopPolygon(h.pieces)),
    area: r.area,
  }));
  const points: DisplayPoint[] = [];
  for (const e of separatePoints(entities)) {
    const at = output.points?.[e.id];
    if (at) points.push({ id: e.id, x: at.x, y: at.y });
  }
  return { sketchId, name, frame: frameVectors(output.frame), curves, curveIds, regions, points };
}

function inside(poly: readonly Vec2[], p: Vec2): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/**
 * The region under a plane-local point: inside its outer loop and inside none of its holes. Where regions are nested
 * (a disc inside a plate), the smaller one is the one the user points at, so the innermost wins.
 */
export function regionAt(sketch: DisplaySketch, p: Vec2): DisplayRegion | null {
  let best: DisplayRegion | null = null;
  for (const r of sketch.regions) {
    if (r.outer.length < 3 || !inside(r.outer, p)) continue;
    if (r.holes.some((h) => h.length >= 3 && inside(h, p))) continue;
    if (!best || r.area < best.area) best = r;
  }
  return best;
}

/** Plane-local point to world, using the sketch's frame. */
export function planeToWorld(frame: DisplaySketch['frame'], p: Vec2): Vec3 {
  return [
    frame.origin[0] + frame.x[0] * p.x + frame.y[0] * p.y,
    frame.origin[1] + frame.x[1] * p.x + frame.y[1] * p.y,
    frame.origin[2] + frame.x[2] * p.x + frame.y[2] * p.y,
  ];
}

/**
 * The region a ray hits first, on any finished sketch. The ray is given in world coordinates. Among sketches, the nearest
 * plane crossing wins, so a sketch in front of another is the one picked.
 */
export function pickRegion(sketches: readonly DisplaySketch[], origin: Vec3, dir: Vec3): { sketch: DisplaySketch; region: DisplayRegion; distance: number } | null {
  let best: { sketch: DisplaySketch; region: DisplayRegion; distance: number } | null = null;
  for (const s of sketches) {
    const n = s.frame.normal;
    const denom = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2];
    if (Math.abs(denom) < 1e-9) continue;
    const o = s.frame.origin;
    const t = ((o[0] - origin[0]) * n[0] + (o[1] - origin[1]) * n[1] + (o[2] - origin[2]) * n[2]) / denom;
    if (t <= 0) continue;
    const hit: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
    const d: Vec3 = [hit[0] - o[0], hit[1] - o[1], hit[2] - o[2]];
    const p = { x: d[0] * s.frame.x[0] + d[1] * s.frame.x[1] + d[2] * s.frame.x[2], y: d[0] * s.frame.y[0] + d[1] * s.frame.y[1] + d[2] * s.frame.y[2] };
    const region = regionAt(s, p);
    if (region && (!best || t < best.distance)) best = { sketch: s, region, distance: t };
  }
  return best;
}

/**
 * The region a new feature starts with, from a sketch's document regions. A single region is the answer. Several
 * regions have one answer only when one of them is the outer boundary of the others: it has them all as holes, so the
 * solid keeps its holes open. Otherwise (separate shapes) nothing is chosen, and the user clicks the region they want.
 */
export function defaultRegion(regions: readonly DetectedRegion[]): DetectedRegion | null {
  if (regions.length === 0) return null;
  if (regions.length === 1) return regions[0]!;
  for (const candidate of regions) {
    const holeIds = new Set(candidate.holes.map((h) => h.entities.join('|')));
    const others = regions.filter((r) => r !== candidate);
    if (others.every((r) => holeIds.has(r.outer.entities.join('|')))) return candidate;
  }
  return null;
}

/**
 * All the regions a new feature starts with: the one of defaultRegion, or, for a sketch that holds only text, every letter
 * without the holes in it. Nobody means one letter of a word.
 */
export function defaultRegions(regions: readonly DetectedRegion[]): readonly DetectedRegion[] {
  if (regions.length > 1 && regions.every((r) => r.outer.entities.every(isTextPiece))) return materialRegions(regions);
  const one = defaultRegion(regions);
  return one ? [one] : [];
}

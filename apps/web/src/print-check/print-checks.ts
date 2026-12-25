// The printability checks (P7-05). Plain TypeScript: the worker runs them, and tests call them with meshes from the real
// kernel. Nothing here changes the model: a finding is a report, and the user decides what to do about it.
//
// What is checked, per part, in the chosen up direction:
//   - closed and valid: the kernel's validity, and every mesh edge shared by exactly two triangles;
//   - separate lumps: pieces of the surface that do not touch;
//   - size against the bed: the height along up, and the footprint in the bed's X and Y (axis-aligned, no rotation search);
//   - a flat face on the bed: the area of the lowest, level surface;
//   - overhangs: downward surfaces more than 45 degrees from the vertical (within 45 degrees of straight down), in mm2;
//   - walls thinner than the minimum: rays cast from sampled points into the material, along the inward normal;
//   - holes smaller than the minimum: round holes (cylinders with material around them) of a diameter below it.
// Wall thickness is a sample of rays on the display mesh, not a proof. See PRINT_CHECK_LIMITS.
import {
  add,
  dot,
  edgeStatus,
  length,
  lumpCount,
  meshBounds,
  normalAt,
  scale,
  seededRandom,
  sub,
  triangleCount,
  triangleNormalArea,
  unit,
  vertexAt,
  weld,
  type PrintMesh,
  type Vec3,
} from './print-mesh';
import { betterWay, waysUp } from '@cad/engine/way-up';
import { TriangleGrid } from './ray-grid';

export type UpAxis = 'z' | '-z' | 'x' | '-x' | 'y' | '-y';

export const UP_AXES: readonly { readonly id: UpAxis; readonly label: string }[] = [
  { id: 'z', label: '+Z (default: the model stands on its base)' },
  { id: '-z', label: '-Z (upside down)' },
  { id: 'y', label: '+Y' },
  { id: '-y', label: '-Y' },
  { id: 'x', label: '+X' },
  { id: '-x', label: '-X' },
];

export function upVector(up: UpAxis): Vec3 {
  return up === 'z' ? [0, 0, 1] : up === '-z' ? [0, 0, -1] : up === 'y' ? [0, 1, 0] : up === '-y' ? [0, -1, 0] : up === 'x' ? [1, 0, 0] : [-1, 0, 0];
}

/** The overhang limit: a downward surface past 45 degrees from the vertical, i.e. within 45 degrees of straight down. */
export const OVERHANG_DEG = 45;
const OVERHANG_COS = Math.cos((OVERHANG_DEG * Math.PI) / 180);
/** A flat face on the bed: its normal is within about 2.6 degrees of straight down. */
const FLAT_COS = 0.999;
/** Vertices within this distance (mm) of the lowest level count as on the bed. */
const BED_TOL = 1e-3;

export interface PrintBed {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface PrintSettings {
  readonly bed: PrintBed;
  /** Walls thinner than this (mm) are reported. */
  readonly minWall: number;
  /** Round holes narrower than this (mm) across are reported. */
  readonly minHole: number;
  /** The filament that is in the printer: a material of the language. No check depends on it; the assistant designs with it. */
  readonly filament: string;
}

/** A Bambu Lab A1 mini with PLA. */
export const DEFAULT_PRINT_SETTINGS: PrintSettings = { bed: { x: 180, y: 180, z: 180 }, minWall: 0.8, minHole: 1, filament: 'pla' };

/** A face of the part, as the kernel describes it (see the face fingerprint). Only the fields the checks read. */
export interface PrintFace {
  readonly index: number;
  readonly geom: string;
  readonly centroid: Vec3;
  readonly axis?: Vec3;
  readonly radius?: number;
  readonly location?: Vec3;
}

export interface PrintPart {
  readonly bodyId: string;
  readonly name: string;
  readonly mesh: PrintMesh;
  readonly faces: readonly PrintFace[];
  /** The kernel's own validity answer for the body. */
  readonly kernelValid: boolean;
}

export interface PrintOptions {
  readonly up: UpAxis;
  readonly settings: PrintSettings;
  /** Rays cast per part for the wall check. More is slower and finds more of a thin wall. */
  readonly samples?: number;
  readonly seed?: number;
}

export type ProblemKind = 'closed' | 'valid' | 'lumps' | 'bed' | 'bedFace' | 'overhang' | 'wall' | 'hole';

export interface Problem {
  readonly kind: ProblemKind;
  /** The sentence the user reads, with its numbers. */
  readonly text: string;
  /** Where it is, in mm, for the view and the jump list. Null when the problem is about the whole part. */
  readonly at: Vec3 | null;
}

export interface PartPrintReport {
  readonly bodyId: string;
  readonly name: string;
  readonly problems: readonly Problem[];
  readonly size: Vec3;
  /** The extent along the up direction. */
  readonly height: number;
  readonly footprint: readonly [number, number];
  readonly overhangArea: number;
  readonly bedArea: number;
  /** Another way up with clearly less overhang, or null. */
  readonly better: { readonly up: UpAxis; readonly overhang: number } | null;
  readonly lumps: number;
  readonly boundaryEdges: number;
  readonly nonManifoldEdges: number;
  readonly wallSamples: number;
  readonly thinWallSamples: number;
  /** The thinnest wall any sample found (mm), or null when no ray hit the far side. */
  readonly minWall: number | null;
  readonly holes: readonly { readonly at: Vec3; readonly diameter: number }[];
  /** Milliseconds this part took. */
  readonly elapsedMs: number;
}

export interface PrintHooks {
  progress(fraction: number, stage: string): void;
  /** Checked between chunks of work. True stops the check. */
  cancelled(): boolean;
  /** Lets other messages (the cancel) be read between chunks. */
  pause(): Promise<void>;
}

export class PrintCheckCancelled extends Error {
  constructor() {
    super('the print check was cancelled');
    this.name = 'PrintCheckCancelled';
  }
}

/** The stated limits of the method, shown with every report. Kept beside the checks so the words and the method stay together. */
export const PRINT_CHECK_LIMITS: readonly string[] = [
  'Wall thickness is a sample: rays are cast from random points of the surface, so a thin wall that no sample meets is not reported. "No problem found" does not mean the part has no thin walls.',
  'A wall is measured along the surface normal to the far side. A wall that is thin only at a slant can read thicker than it is.',
  'Overhangs are read from the display facets of the part. Support is not computed: the check gives the area of the overhang, not where supports belong.',
  'Only round holes are checked for size. Slots and other shapes are not.',
  'The bed fit looks at one part at a time, turned flat on the plate in steps of 1 degree. How several parts lie together is up to your slicer.',
  'The closed-surface check reads the display mesh. The kernel validity check reads the exact shape.',
];

/** Runs every check on each part, one part after another. Chunks of work yield to the event loop, so a cancel gets through. */
export async function runPrintCheck(parts: readonly PrintPart[], options: PrintOptions, hooks: PrintHooks): Promise<PartPrintReport[]> {
  const out: PartPrintReport[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (hooks.cancelled()) throw new PrintCheckCancelled();
    const share = 1 / parts.length;
    const base = i * share;
    out.push(await checkPart(parts[i]!, options, hooks, (f, stage) => hooks.progress(base + f * share, stage)));
  }
  hooks.progress(1, 'Done');
  return out;
}

async function checkPart(part: PrintPart, options: PrintOptions, hooks: PrintHooks, progress: (f: number, stage: string) => void): Promise<PartPrintReport> {
  const started = performance.now();
  const m = part.mesh;
  const up = upVector(options.up);
  const { min, max } = meshBounds(m);
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const problems: Problem[] = [];

  progress(0.02, 'Closed and valid');
  const welded = weld(m);
  const edges = edgeStatus(m, welded);
  const lumps = lumpCount(m, welded);
  if (!part.kernelValid) problems.push({ kind: 'valid', text: 'The kernel reports this solid as not valid. Its shape is not sound, so the slicer may reject it.', at: null });
  if (triangleCount(m) === 0) {
    // Nothing to print: no surface, so no bed, walls or overhangs to measure.
    problems.push({ kind: 'closed', text: 'The part has no surface to print. Its shape tessellated to nothing.', at: null });
    progress(1, 'Part done');
    await hooks.pause();
    return emptyReport(part, problems, started);
  }
  if (edges.boundary > 0) {
    problems.push({ kind: 'closed', text: `The surface is open: ${edges.boundary} edge${edges.boundary === 1 ? ' has' : 's have'} only one face. A slicer cannot fill an open surface.`, at: null });
  }
  if (edges.nonManifold > 0) {
    problems.push({ kind: 'closed', text: `${edges.nonManifold} edge${edges.nonManifold === 1 ? ' is' : 's are'} shared by more than two faces.`, at: null });
  }
  if (lumps > 1) {
    problems.push({ kind: 'lumps', text: `The part is ${lumps} separate pieces that do not touch. Each prints as its own piece.`, at: null });
  }
  await hooks.pause();
  if (hooks.cancelled()) throw new PrintCheckCancelled();

  // Height and footprint in the chosen orientation.
  progress(0.08, 'Bed and overhangs');
  let low = Infinity;
  let high = -Infinity;
  const heights = new Float64Array(m.positions.length / 3);
  for (let v = 0; v < heights.length; v++) {
    const h = dot(vertexAt(m, v), up);
    heights[v] = h;
    if (h < low) low = h;
    if (h > high) high = h;
  }
  const height = high - low;
  const axes = (['x', 'y', 'z'] as const).filter((_, k) => Math.abs(up[k]!) < 0.5);
  const footprint = axes.map((a) => {
    const k = a === 'x' ? 0 : a === 'y' ? 1 : 2;
    return max[k]! - min[k]!;
  }) as [number, number];
  const bed = options.settings.bed;
  if (height > bed.z + 1e-6) {
    problems.push({ kind: 'bed', text: `The part is ${round(height)} mm tall in this orientation. The bed is ${bed.z} mm high. Turn the part, or print it in pieces.`, at: null });
  }
  const fitsFootprint = (footprint[0] <= bed.x + 1e-6 && footprint[1] <= bed.y + 1e-6) || (footprint[0] <= bed.y + 1e-6 && footprint[1] <= bed.x + 1e-6);
  const turn = fitsFootprint ? undefined : turnThatFits(m, up, bed);
  if (!fitsFootprint) {
    problems.push({
      kind: 'bed',
      text: `The footprint is ${round(footprint[0])} × ${round(footprint[1])} mm. The bed is ${bed.x} × ${bed.y} mm. ${turn === undefined ? 'It does not fit in any direction: print it in pieces.' : `It fits when you turn it ${turn}° flat on the plate, in your slicer.`}`,
      at: null,
    });
  }

  // Triangles on the bed level, the bed area, and overhang triangles. A normal is the vertex normals' average, so its
  // side is the outward side the kernel gives, not the winding.
  let bedArea = 0;
  let overhangArea = 0;
  const overhangCentre: [number, number, number] = [0, 0, 0];
  const overhangFaceArea = new Map<number, number>();
  const triangles = triangleCount(m);
  const normals = new Array<Vec3>(triangles);
  const areas = new Float64Array(triangles);
  for (let t = 0; t < triangles; t++) {
    const { area } = triangleNormalArea(m, t);
    areas[t] = area;
    if (area === 0) {
      normals[t] = [0, 0, 0];
      continue;
    }
    const v0 = m.indices[3 * t]!;
    const v1 = m.indices[3 * t + 1]!;
    const v2 = m.indices[3 * t + 2]!;
    const avg = add(add(normalAt(m, v0), normalAt(m, v1)), normalAt(m, v2));
    const n = unit(avg);
    normals[t] = n;
    const onBed = heights[v0]! <= low + BED_TOL && heights[v1]! <= low + BED_TOL && heights[v2]! <= low + BED_TOL;
    const down = dot(n, up);
    if (onBed && down < -FLAT_COS) {
      bedArea += area;
    } else if (!onBed && down < -OVERHANG_COS) {
      overhangArea += area;
      const c = centroidOf(m, t);
      for (let a = 0; a < 3; a++) overhangCentre[a] = overhangCentre[a]! + c[a]! * area;
      const face = m.triangleFace[t]!;
      overhangFaceArea.set(face, (overhangFaceArea.get(face) ?? 0) + area);
    }
  }
  if (overhangArea > 0) {
    const at: Vec3 = [overhangCentre[0] / overhangArea, overhangCentre[1] / overhangArea, overhangCentre[2] / overhangArea];
    problems.push({
      kind: 'overhang',
      text: `Overhang: ${round(overhangArea)} mm² of surface points down more than ${OVERHANG_DEG}° from the vertical. It needs support, or a different orientation.`,
      at,
    });
  }
  if (bedArea <= 1e-6) {
    problems.push({ kind: 'bedFace', text: 'No flat face is on the bed in this orientation. The part rests on an edge or a point, so it may not stick.', at: null });
  }
  await hooks.pause();
  if (hooks.cancelled()) throw new PrintCheckCancelled();

  // Walls: rays from sampled points along the inward normal.
  progress(0.15, 'Wall thickness');
  const grid = new TriangleGrid(m);
  const samples = options.samples ?? 4000;
  const rand = seededRandom(options.seed ?? 7);
  const cumulative = new Float64Array(triangles);
  let total = 0;
  for (let t = 0; t < triangles; t++) {
    total += areas[t]!;
    cumulative[t] = total;
  }
  const thin: { at: Vec3; thickness: number }[] = [];
  let measured = 0;
  let minWall: number | null = null;
  const chunk = 250;
  for (let s = 0; s < samples && total > 0; s++) {
    const pick = rand() * total;
    const t = lowerBound(cumulative, pick);
    if (areas[t] === 0) continue;
    const r1 = rand();
    const r2 = rand();
    const a = 1 - Math.sqrt(r1);
    const b = Math.sqrt(r1) * (1 - r2);
    const c = Math.sqrt(r1) * r2;
    const p = surfacePoint(m, t, a, b, c);
    const n0 = normalAt(m, m.indices[3 * t]!);
    const n1 = normalAt(m, m.indices[3 * t + 1]!);
    const n2 = normalAt(m, m.indices[3 * t + 2]!);
    let n = unit([a * n0[0] + b * n1[0] + c * n2[0], a * n0[1] + b * n1[1] + c * n2[1], a * n0[2] + b * n1[2] + c * n2[2]]);
    if (length(n) === 0) n = normals[t]!;
    if (length(n) === 0) continue;
    const d = grid.firstHit(p, scale(n, -1));
    if (!Number.isFinite(d)) continue;
    measured++;
    if (minWall === null || d < minWall) minWall = d;
    if (d < options.settings.minWall) thin.push({ at: p, thickness: d });
    if ((s + 1) % chunk === 0) {
      progress(0.15 + (0.7 * (s + 1)) / samples, 'Wall thickness');
      await hooks.pause();
      if (hooks.cancelled()) throw new PrintCheckCancelled();
    }
  }
  const clusters = clusterWalls(thin, Math.max(1, 2 * options.settings.minWall));
  for (const c of clusters) {
    problems.push({
      kind: 'wall',
      text: `Wall ${round(c.thickness, 2)} mm thick (under ${options.settings.minWall} mm) at ${fmt(c.at)}, from ${c.count} sampled point${c.count === 1 ? '' : 's'}.`,
      at: c.at,
    });
  }

  // Round holes narrower than the minimum: a cylinder with material just outside its wall.
  progress(0.9, 'Holes');
  const holes: { at: Vec3; diameter: number }[] = [];
  for (const face of part.faces) {
    if (face.geom !== 'cylinder' || face.radius === undefined || face.axis === undefined || face.location === undefined) continue;
    if (2 * face.radius >= options.settings.minHole) continue;
    const c = triangleCentroidOfFace(m, face.index);
    if (!c) continue;
    const ax = unit(face.axis);
    const along = dot(sub(c, face.location), ax);
    const radial = sub(sub(c, face.location), scale(ax, along));
    const rl = length(radial);
    if (rl < 1e-9) continue;
    const outside = add(c, scale(radial, Math.max(0.02 * face.radius, 0.005) / rl));
    if (grid.contains(outside)) holes.push({ at: face.centroid, diameter: 2 * face.radius });
  }
  for (const h of holes) {
    problems.push({ kind: 'hole', text: `Hole ${round(h.diameter, 2)} mm across (under ${options.settings.minHole} mm) at ${fmt(h.at)}.`, at: h.at });
  }

  progress(1, 'Part done');
  await hooks.pause();
  return {
    bodyId: part.bodyId,
    name: part.name,
    problems,
    size,
    height,
    footprint,
    overhangArea,
    bedArea,
    better: betterOf(m, options.up),
    lumps,
    boundaryEdges: edges.boundary,
    nonManifoldEdges: edges.nonManifold,
    wallSamples: measured,
    thinWallSamples: thin.length,
    minWall,
    holes,
    elapsedMs: performance.now() - started,
  };
}

/** The report of a part with no surface: nothing is measured, so every measure is zero. */
function emptyReport(part: PrintPart, problems: Problem[], started: number): PartPrintReport {
  return {
    bodyId: part.bodyId,
    name: part.name,
    problems,
    size: [0, 0, 0],
    height: 0,
    footprint: [0, 0],
    overhangArea: 0,
    bedArea: 0,
    better: null,
    lumps: 0,
    boundaryEdges: 0,
    nonManifoldEdges: 0,
    wallSamples: 0,
    thinWallSamples: 0,
    minWall: null,
    holes: [],
    elapsedMs: performance.now() - started,
  };
}

/** Groups thin-wall samples that lie within `radius` of a cluster's first point. The cluster keeps its thinnest point. */
export function clusterWalls(thin: readonly { at: Vec3; thickness: number }[], radius: number): { at: Vec3; thickness: number; count: number }[] {
  const out: { at: Vec3; thickness: number; count: number }[] = [];
  for (const s of [...thin].sort((a, b) => a.thickness - b.thickness)) {
    const hit = out.find((c) => length(sub(c.at, s.at)) <= radius);
    if (hit) hit.count++;
    else out.push({ at: s.at, thickness: s.thickness, count: 1 });
  }
  return out;
}

function lowerBound(cumulative: Float64Array, value: number): number {
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function surfacePoint(m: PrintMesh, t: number, a: number, b: number, c: number): Vec3 {
  const p0 = vertexAt(m, m.indices[3 * t]!);
  const p1 = vertexAt(m, m.indices[3 * t + 1]!);
  const p2 = vertexAt(m, m.indices[3 * t + 2]!);
  return [a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1], a * p0[2] + b * p1[2] + c * p2[2]];
}

function centroidOf(m: PrintMesh, t: number): Vec3 {
  const p0 = vertexAt(m, m.indices[3 * t]!);
  const p1 = vertexAt(m, m.indices[3 * t + 1]!);
  const p2 = vertexAt(m, m.indices[3 * t + 2]!);
  return [(p0[0] + p1[0] + p2[0]) / 3, (p0[1] + p1[1] + p2[1]) / 3, (p0[2] + p1[2] + p2[2]) / 3];
}

/** The centroid of the largest triangle of a face: a point on the face, used to find which side of it is material. */
function triangleCentroidOfFace(m: PrintMesh, face: number): Vec3 | null {
  let best = -1;
  let bestArea = -1;
  for (let t = 0; t < triangleCount(m); t++) {
    if (m.triangleFace[t] !== face) continue;
    const { area } = triangleNormalArea(m, t);
    if (area > bestArea) {
      bestArea = area;
      best = t;
    }
  }
  return best < 0 ? null : centroidOf(m, best);
}

function betterOf(m: PrintMesh, now: UpAxis): PartPrintReport['better'] {
  const found = betterWay(waysUp([m]), now);
  return found ? { up: found.best.up, overhang: found.best.overhang } : null;
}

/** The smallest turn flat on the plate (degrees) with which the part fits the bed, or undefined. */
export function turnThatFits(m: PrintMesh, up: Vec3, bed: { readonly x: number; readonly y: number }): number | undefined {
  const [a, b] = [0, 1, 2].filter((k) => Math.abs(up[k]!) < 0.5) as [number, number];
  for (let deg = 0; deg < 180; deg++) {
    const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < m.positions.length; i += 3) {
      const [p, q] = [m.positions[i + a]!, m.positions[i + b]!];
      const [x, y] = [c * p - s * q, s * p + c * q];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    if (x1 - x0 <= bed.x + 1e-6 && y1 - y0 <= bed.y + 1e-6) return deg;
  }
  return undefined;
}

export function round(value: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

export function fmt(p: Vec3): string {
  return `(${round(p[0])}, ${round(p[1])}, ${round(p[2])}) mm`;
}

/** The one-line verdict for a part: "No problem found" when no check found one, otherwise the number of problems. */
export function verdictOf(report: PartPrintReport): string {
  if (report.problems.length === 0) return 'No problem found';
  return `${report.problems.length} problem${report.problems.length === 1 ? '' : 's'} found`;
}


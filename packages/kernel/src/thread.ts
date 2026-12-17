/**
 * ISO metric thread grooves: the kernel operation `thread` (contract.ts). Research: docs/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md
 * section 5. The profile constants are ISO 68-1 / ISO 262: external minor = d - 1.22687 P (depth 0.61343 P); internal minor
 * D1 = d - 1.08253 P (depth 0.54127 P). External: crest flat P/8 at the major, flanks at 30 degrees, root flat P/6 at the minor
 * (P - P/8 - 2 * 0.61343 P tan 30). Internal (30 degrees too): flat
 * P/4 at the minor, flat P/8 at the major. The groove is a trapezoid in the thread's meridian plane, swept one turn per
 * pitch, so its volume is the Pappus value A * 2 pi * r_c * (length / pitch) with r_c the centroid's radius.
 * Clearance moves the whole profile radially by c/2 (see threadGeometry); an external thread with clearance adds a ring of
 * the turned-down shell from the moved crest to the rod's surface. The flanks are at 30 degrees, as ISO 68-1 gives.
 */
import { KernelError } from './errors.js';
import type { Kernel, Scope, SweepResult } from './kernel.js';
import type { Handle } from './occt/adapter.js';
import type { OcctAdapter } from './occt/adapter.js';
import { finite, invalid, length, unitVec3, vec3 } from './validate.js';
import type { Hand, Vec3 } from './types.js';

/** How far the groove's cover reaches past the body's surface, along the flank line (mm). Keeps the boolean off coincident faces. */
export const COVER_OVERLAP = 0.1;
/**
 * The groove's full width at the cover must stay under the pitch, or adjacent turns of the groove overlap. The cover
 * overlap is shortened when the flank would widen past this fraction of the pitch (M3x0.5 at 0.1 mm does).
 */
const MAX_COVER_WIDTH = 0.98;
/** The shortest cover overlap that still clears the body's surface (mm). */
const MIN_COVER_OVERLAP = 0.01;
/** Relative tolerance on the groove's volume against its Pappus value. */
const VOLUME_TOL = 1e-3;

export interface ThreadSpec {
  kind: 'external' | 'internal';
  diameter: number;
  pitch: number;
  length: number;
  hand: Hand;
  clearance?: number;
  origin?: Vec3;
  axis?: Vec3;
}

/** The groove as the library builds it, plus the numbers a test checks it against. */
export interface ThreadGeometry {
  /** The helical sweep: its trapezoid's radii and half widths, the pitch and the length. */
  groove: { pitch: number; length: number; coverRadius: number; rootRadius: number; coverHalfWidth: number; rootHalfWidth: number };
  /** The turned-down shell an external thread with clearance is fused with (null otherwise). */
  ring: { inner: number; outer: number; length: number } | null;
  /** The surface the groove's cover is set on before any overlap: the rod's crest (external) or the bore (internal). */
  bodyRadius: number;
  /** The groove volume as built, including the overlaps (the sweep plus the ring, less what they share). */
  grooveVolume: number;
  /** The volume of the groove that lies inside the body, from the formula: what a cut removes. */
  voidInside: number;
}

/** Pappus volume of a trapezoidal meridian section swept one turn per pitch over `length`. */
export function trapezoidVolume(cover: number, root: number, coverHalfWidth: number, rootHalfWidth: number, length: number, pitch: number): number {
  const depth = Math.abs(cover - root);
  const wc = 2 * coverHalfWidth;
  const wr = 2 * rootHalfWidth;
  const area = ((wc + wr) / 2) * depth;
  const yc = (depth * (wr + 2 * wc)) / (3 * (wr + wc));
  const rc = root + Math.sign(cover - root) * yc;
  return area * 2 * Math.PI * rc * (length / pitch);
}

/**
 * The ISO groove for a thread: its library parameters and the volumes, all from the formulas below. Pure.
 *
 * Clearance (a diametral allowance, as ISO 965 gives a bolt and a nut): the whole profile moves radially by c/2, on that part
 * only. External: the bolt's major, pitch and root radii are each smaller by c/2 (the rod is turned down by c/2 along the
 * thread), so its flanks are the basic flanks moved in by c/2. Internal: the nut's minor, pitch and major radii are each
 * larger by c/2, so its bore (drilled at the minor diameter plus c) and its groove are moved out by c/2. The flank slope
 * and the flat widths do not change, so a bolt and a nut with the same clearance have a flank gap of c times the flank's
 * slope, and a bolt's crest clears a nut's root by c.
 *
 * External with clearance: the groove is a helical sweep of the trapezoid from the moved root up to the moved crest, plus a
 * ring of the turned-down shell from the moved crest to the rod's surface (the rod's outer radius). The ring has no tooth
 * in it, so it is the whole annulus over the thread length; the sweep reaches into the ring by the cover overlap.
 */
export function threadGeometry(spec: ThreadSpec): ThreadGeometry {
  const d = length('thread', 'diameter', spec.diameter);
  const P = length('thread', 'pitch', spec.pitch);
  const L = length('thread', 'length', spec.length);
  const c = spec.clearance === undefined ? 0 : finite('thread', 'clearance', spec.clearance);
  if (c < 0 || c >= P / 2) throw invalid('thread', `clearance must be at least 0 and below half the pitch (${P / 2} mm), got ${c}`);
  if (P > d / 4) {
    throw new KernelError({ reason: 'INVALID_INPUT', feature: 'thread', message: `pitch ${P} mm is more than a quarter of the diameter ${d} mm: not an ISO metric thread` });
  }
  if (L < P) throw invalid('thread', `length ${L} mm is shorter than one pitch ${P} mm`);
  if (spec.kind !== 'external' && spec.kind !== 'internal') throw invalid('thread', `kind must be external or internal, got ${String(spec.kind)}`);
  if (spec.hand !== 'right' && spec.hand !== 'left') throw invalid('thread', `hand must be right or left, got ${String(spec.hand)}`);
  const major = d / 2;
  // The basic profile at zero clearance: the base radius (crest for external, minor for internal), the far radius (the
  // root, or the major), and the half widths at the base and at the far end.
  const external = spec.kind === 'external';
  const base0 = external ? major : (d - 1.08253 * P) / 2;
  const far0 = external ? (d - 1.22687 * P) / 2 : major;
  // External: crest flat P/8 at the major, depth 0.61343 P, flanks at 30 degrees, so the root flat is what is left:
  // P - P/8 - 2 depth tan 30 (P/6). Internal: flat P/4 at the minor, flat P/8 at the major, depth 0.54127 P, which is 30 too.
  const extDepth = 0.61343 * P;
  const rootFlat = P - P / 8 - 2 * extDepth * Math.tan(Math.PI / 6);
  const baseHW = external ? (7 * P) / 16 : (3 * P) / 8;
  const farHW = external ? rootFlat / 2 : P / 16;
  // The whole profile moves by c/2: outward for an internal groove, inward for an external one.
  const move = external ? -c / 2 : c / 2;
  const coverBase = base0 + move;
  const root = far0 + move;
  // The flank slope is the basic one: the moved profile keeps it, so the half width at a radius is the basic one shifted.
  const slope = (baseHW - farHW) / (base0 - far0);
  const sign = external ? 1 : -1;
  // The flank line is kept when the cover moves; the overlap is shortened until the full width at the cover is at most
  // MAX_COVER_WIDTH * P, so adjacent turns of the groove do not meet.
  const widen = Math.abs(slope);
  const overlap = Math.min(COVER_OVERLAP, Math.max(0, (MAX_COVER_WIDTH * P) / 2 - baseHW) / widen);
  if (overlap < MIN_COVER_OVERLAP) {
    throw new KernelError({ reason: 'INVALID_INPUT', feature: 'thread', message: `the cover overlap for this profile would be ${overlap.toFixed(4)} mm: the flanks leave no room under one pitch (pitch ${P} mm, clearance ${c} mm)` });
  }
  const coverRadius = coverBase + sign * overlap;
  const coverHalfWidth = farHW + (coverRadius - root) * slope;
  const rootHalfWidth = farHW;
  // The turned-down shell (external with clearance): from the moved crest out past the rod's surface.
  const ring = external && c > 0 ? { inner: coverBase, outer: major + COVER_OVERLAP, length: L } : null;
  const groove = { pitch: P, length: L, coverRadius, rootRadius: root, coverHalfWidth, rootHalfWidth };
  const sweep = trapezoidVolume(coverRadius, root, coverHalfWidth, rootHalfWidth, L, P);
  // The sweep part between the crest and its cover lies inside the ring, so it is counted once.
  const sharedHalfWidth = farHW + (coverBase - root) * slope;
  const shared = ring ? trapezoidVolume(coverRadius, coverBase, coverHalfWidth, sharedHalfWidth, L, P) : 0;
  const shell = ring ? Math.PI * (ring.outer * ring.outer - ring.inner * ring.inner) * L : 0;
  // Inside the body: the trapezoid from the root to the body's base, and the turned-down shell from the crest to the rod's surface.
  const trapInside = trapezoidVolume(coverBase, root, sharedHalfWidth, rootHalfWidth, L, P);
  const bodyShell = external && c > 0 ? Math.PI * (major * major - coverBase * coverBase) * L : 0;
  return {
    groove,
    ring,
    bodyRadius: coverBase,
    grooveVolume: sweep + shell - shared,
    voidInside: trapInside + bodyShell,
  };
}

/** True when edge `index` is a straight line parallel to the axis: a cylinder's seam. */
function isSeamLine(kernel: Kernel, groove: Handle, index: number, axis: Vec3, s: Scope): boolean {
  const m = kernel.measureSub(groove, 'edge', index, s);
  if (m.kind !== 'edge' || m.curve.kind !== 'line' || m.curve.axis === undefined) return false;
  const a = m.curve.axis;
  return Math.abs(a[0] * axis[0] + a[1] * axis[1] + a[2] * axis[2]) > 1 - 1e-9;
}

/**
 * The shell an external thread with clearance is fused with: the annulus from the moved crest to past the rod's surface,
 * over the thread length, placed on the axis at the origin. Built from the kernel's own cylinders and cut.
 */
function ringSolid(kernel: Kernel, ring: { inner: number; outer: number; length: number }, origin: Vec3, axis: Vec3, s: Scope): Handle {
  const outer = s.own(kernel.cylinder(ring.outer, ring.length));
  const innerRaw = s.own(kernel.cylinder(ring.inner, ring.length + 2));
  const inner = kernel.translateBody(innerRaw, [0, 0, -1], s).body;
  const shell = kernel.boolean('cut', outer, inner, s).body;
  return kernel.transformBody(shell, placementMatrix(axis, origin), s).body;
}

/** A 3x4 row-major affine matrix that turns +z onto `axis` and moves the origin to `origin`. */
export function placementMatrix(axis: Vec3, origin: Vec3): number[] {
  const z: Vec3 = [0, 0, 1];
  const dot = z[0] * axis[0] + z[1] * axis[1] + z[2] * axis[2];
  // Rodrigues: R = I + sin K + (1 - cos) K^2, with K the cross product z x axis (degenerate when axis is +z or -z).
  const k: Vec3 = [z[1] * axis[2] - z[2] * axis[1], z[2] * axis[0] - z[0] * axis[2], z[0] * axis[1] - z[1] * axis[0]];
  const sinT = Math.hypot(k[0], k[1], k[2]);
  let R: number[];
  if (sinT < 1e-12) {
    R = dot > 0 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, -1, 0, 0, 0, -1];
  } else {
    const u = [k[0] / sinT, k[1] / sinT, k[2] / sinT];
    const cosT = dot;
    const K = [0, -u[2]!, u[1]!, u[2]!, 0, -u[0]!, -u[1]!, u[0]!, 0];
    const K2 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let m = 0; m < 3; m++) K2[i * 3 + j]! += K[i * 3 + m]! * K[m * 3 + j]!;
    R = [];
    for (let i = 0; i < 9; i++) R.push((i % 4 === 0 ? 1 : 0) + sinT * K[i]! + (1 - cosT) * K2[i]!);
  }
  return [R[0]!, R[1]!, R[2]!, origin[0], R[3]!, R[4]!, R[5]!, origin[1], R[6]!, R[7]!, R[8]!, origin[2]];
}

/**
 * Names the ring path's faces by their surfaces: the cover (the ring's outer surface), the root, the crest (the ring's inner
 * surface) and the two ends. Flanks are not named here: a flank's place among the flanks of a turn cannot be proved from its
 * surface alone, so it is left unnamed and the caller lists it.
 */
function nameByRadius(
  occt: OcctAdapter,
  faces: Handle[],
  names: (string | undefined)[],
  origin: Vec3,
  axis: Vec3,
  geo: ThreadGeometry,
): void {
  const ring = geo.ring!;
  const counters = { cover: 0, root: 0, crest: 0 };
  for (let p = 0; p < faces.length; p++) {
    const surf = occt.surface(faces[p]!);
    if (surf.kind === 'cylinder' && surf.radius !== undefined) {
      const r = surf.radius;
      if (Math.abs(r - ring.outer) < 1e-6) names[p] = `thread:cover:${counters.cover++}`;
      else if (Math.abs(r - geo.groove.rootRadius) < 1e-6) names[p] = `thread:root:${counters.root++}`;
      else if (Math.abs(r - ring.inner) < 1e-6) names[p] = `thread:crest:${counters.crest++}`;
    } else if (surf.kind === 'plane') {
      const c = occt.surfaceCenter(faces[p]!);
      const t = (c[0] - origin[0]) * axis[0] + (c[1] - origin[1]) * axis[1] + (c[2] - origin[2]) * axis[2];
      if (Math.abs(t) < 1e-6) names[p] = 'thread:end:origin';
      else if (Math.abs(t - geo.groove.length) < 1e-6) names[p] = 'thread:end:length';
    }
  }
}

/** Roles of the groove's faces, in the order the library documents: cover, lower flank, root, upper flank, then the ends. */
const ROLES = ['cover', 'flank-lower', 'root', 'flank-upper'] as const;

export function threadGroove(kernel: Kernel, spec: ThreadSpec, s: Scope): SweepResult {
  const occt = kernel.occt;
  const origin = vec3('thread', 'origin', spec.origin ?? [0, 0, 0]);
  const axis = unitVec3('thread', 'axis', spec.axis ?? [0, 0, 1]);
  const geo = threadGeometry(spec);
  const raw = occt.threadGroove(origin, axis, geo.groove);
  let groove = s.own(raw);
  if (geo.ring) groove = kernel.boolean('fuse', groove, ringSolid(kernel, geo.ring, origin, axis, s), s).body;
  if (occt.shapeType(groove) !== 'solid' && occt.subShapeCount(groove, 'solid') !== 1) {
    throw new KernelError({ reason: 'THREAD_FAILED', feature: 'thread', message: 'the groove is not one solid' });
  }
  if (!occt.isValid(groove)) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'thread', message: 'the groove fails validity' });
  // The ring's outer cylinder has a seam line, which the kernel lists against one face. A seam is not an open edge.
  const open = occt.edgeFaces(groove).some((f, i) => f.length !== 2 && !(geo.ring && f.length === 1 && isSeamLine(kernel, groove, i, axis, s)));
  if (open) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'thread', message: 'the groove is open' });
  const volume = occt.volume(groove);
  if (!(Math.abs(volume - geo.grooveVolume) / geo.grooveVolume <= VOLUME_TOL)) {
    throw new KernelError({
      reason: 'THREAD_FAILED',
      feature: 'thread',
      message: `the groove's volume ${volume.toFixed(4)} mm^3 differs from its hand value ${geo.grooveVolume.toFixed(4)} mm^3 by more than 0.1 %`,
    });
  }

  // Names of the right-hand groove's faces, from the documented order and the surface of each face.
  const faces = occt.subShapes(groove, 'face').map((f) => s.own(f));
  const names: (string | undefined)[] = faces.map(() => undefined);
  const count = faces.length - 2;
  if (geo.ring) {
    nameByRadius(occt, faces, names, origin, axis, geo);
  } else if (count > 0 && count % 4 === 0) {
    const per = count / 4;
    const radiusOf = (role: string) => (role === 'cover' ? geo.groove.coverRadius : geo.groove.rootRadius);
    for (let b = 0; b < 4; b++) {
      const role = ROLES[b]!;
      for (let k = 0; k < per; k++) {
        const p = b * per + k;
        const surf = occt.surface(faces[p]!);
        const ok = role === 'cover' || role === 'root' ? surf.kind === 'cylinder' && Math.abs((surf.radius ?? NaN) - radiusOf(role)) < 1e-6 : surf.kind !== 'plane' && surf.kind !== 'cylinder';
        if (ok) names[p] = `thread:${role}:${k}`;
      }
    }
  }
  // The two end faces: the plane at the origin and the plane at the length.
  for (const p of [count, count + 1]) {
    if (p < 0 || p >= faces.length) continue;
    if (occt.surface(faces[p]!).kind !== 'plane') continue;
    const t = (occt.surfaceCenter(faces[p]!)[0] - origin[0]) * axis[0] + (occt.surfaceCenter(faces[p]!)[1] - origin[1]) * axis[1] + (occt.surfaceCenter(faces[p]!)[2] - origin[2]) * axis[2];
    if (Math.abs(t) < 1e-6) names[p] = 'thread:end:origin';
    else if (Math.abs(t - geo.groove.length) < 1e-6) names[p] = 'thread:end:length';
  }

  if (spec.hand === 'right') {
    return named(s, groove, names, faces.length);
  }
  // A left hand: mirror the right-hand groove through the plane across its middle, perpendicular to the axis. The
  // mirror's history carries each face's name to its mirrored face.
  const c: Vec3 = [origin[0] + (geo.groove.length / 2) * axis[0], origin[1] + (geo.groove.length / 2) * axis[1], origin[2] + (geo.groove.length / 2) * axis[2]];
  const cDotA = c[0] * axis[0] + c[1] * axis[1] + c[2] * axis[2];
  const m: number[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) m.push((i === j ? 1 : 0) - 2 * axis[i]! * axis[j]!);
    m.push(2 * cDotA * axis[i]!);
  }
  const mirrored = kernel.transformBody(groove, m, s);
  const outNames: (string | undefined)[] = [];
  const outCount = kernel.occt.subShapeCount(mirrored.body, 'face');
  for (const h of mirrored.history) {
    if (h.from.kind !== 'face' || h.relation === 'deleted') continue;
    for (const to of h.to) if (to.kind === 'face') outNames[to.index] = names[h.from.index];
  }
  return named(s, mirrored.body, outNames, outCount, true);
}

/** The groove body with its face origins. Faces whose name could not be proved carry none (they are listed by the caller). */
function named(s: Scope, body: import('./occt/adapter.js').Handle, names: (string | undefined)[], faceCount: number, owned = false): SweepResult {
  void owned;
  const origins: { face: number; origin: string }[] = [];
  for (let p = 0; p < faceCount; p++) if (names[p] !== undefined) origins.push({ face: p, origin: names[p]! });
  return { body: s.keep(body), history: [], origins };
}

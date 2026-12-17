/**
 * ISO metric thread grooves: the kernel operation `thread` (contract.ts). Research: docs/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md
 * section 5. The profile constants are ISO 68-1 / ISO 262: external minor = d - 1.22687 P (depth 0.61343 P); internal minor
 * D1 = d - 1.08253 P (depth 0.54127 P). External: crest flat P/8 at the major, root flat P/4 at the minor. Internal: flat
 * P/4 at the minor, flat P/8 at the major. The groove is a trapezoid in the thread's meridian plane, swept one turn per
 * pitch, so its volume is the Pappus value A * 2 pi * r_c * (length / pitch) with r_c the centroid's radius.
 */
import { KernelError } from './errors.js';
import type { Kernel, Scope, SweepResult } from './kernel.js';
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
  groove: { pitch: number; length: number; coverRadius: number; rootRadius: number; coverHalfWidth: number; rootHalfWidth: number };
  /** The body's surface the cover is set on (crest of the rod, or the bore of the nut), before any overlap. */
  bodyRadius: number;
  /** The groove volume as built, including the cover overlap. */
  grooveVolume: number;
  /** The volume of the groove that lies inside the body (between the body's surface and the root). */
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

/** The ISO groove for a thread: its library parameters and the two volumes. Pure. */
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
  const major = d / 2;
  let coverBase: number;
  let root: number;
  let cHW: number;
  let rHW: number;
  let sign: number;
  if (spec.kind === 'external') {
    coverBase = major - c / 2;
    root = (d - 1.22687 * P) / 2;
    cHW = (7 * P) / 16;
    rHW = P / 8;
    sign = 1;
  } else {
    coverBase = (d - 1.08253 * P) / 2 + c / 2;
    root = major;
    cHW = (3 * P) / 8;
    rHW = P / 16;
    sign = -1;
  }
  if (spec.kind !== 'external' && spec.kind !== 'internal') throw invalid('thread', `kind must be external or internal, got ${String(spec.kind)}`);
  if (spec.hand !== 'right' && spec.hand !== 'left') throw invalid('thread', `hand must be right or left, got ${String(spec.hand)}`);
  // The flank line is kept when the cover moves: the half width is linear in the radius through the two ends. Moving the
  // cover outward (or inward, for an internal groove) widens the groove by |slope| per mm, so the overlap is shortened
  // until the full width at the cover is at most MAX_COVER_WIDTH * P.
  const slope = (cHW - rHW) / (coverBase - root);
  const widen = Math.abs(slope);
  const overlap = Math.min(COVER_OVERLAP, Math.max(0, (MAX_COVER_WIDTH * P) / 2 - cHW) / widen);
  if (overlap < MIN_COVER_OVERLAP) {
    throw new KernelError({ reason: 'INVALID_INPUT', feature: 'thread', message: `the cover overlap for this profile would be ${overlap.toFixed(4)} mm: the flanks leave no room under one pitch (pitch ${P} mm, clearance ${c} mm)` });
  }
  const coverRadius = coverBase + sign * overlap;
  const coverHalfWidth = rHW + (coverRadius - root) * slope;
  const groove = { pitch: P, length: L, coverRadius, rootRadius: root, coverHalfWidth, rootHalfWidth: rHW };
  return {
    groove,
    bodyRadius: coverBase,
    grooveVolume: trapezoidVolume(coverRadius, root, coverHalfWidth, rHW, L, P),
    voidInside: trapezoidVolume(coverBase, root, cHW, rHW, L, P),
  };
}

/** Roles of the groove's faces, in the order the library documents: cover, lower flank, root, upper flank, then the ends. */
const ROLES = ['cover', 'flank-lower', 'root', 'flank-upper'] as const;

export function threadGroove(kernel: Kernel, spec: ThreadSpec, s: Scope): SweepResult {
  const occt = kernel.occt;
  const origin = vec3('thread', 'origin', spec.origin ?? [0, 0, 0]);
  const axis = unitVec3('thread', 'axis', spec.axis ?? [0, 0, 1]);
  const geo = threadGeometry(spec);
  const raw = occt.threadGroove(origin, axis, geo.groove);
  const groove = s.own(raw);
  if (occt.shapeType(groove) !== 'solid' && occt.subShapeCount(groove, 'solid') !== 1) {
    throw new KernelError({ reason: 'THREAD_FAILED', feature: 'thread', message: 'the groove is not one solid' });
  }
  if (!occt.isValid(groove)) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'thread', message: 'the groove fails validity' });
  if (!occt.edgeFaces(groove).every((f) => f.length === 2)) throw new KernelError({ reason: 'INVALID_RESULT', feature: 'thread', message: 'the groove is open' });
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
  if (count > 0 && count % 4 === 0) {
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

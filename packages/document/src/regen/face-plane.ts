// Sketch planes on a flat face of a body. Pure data in, pure data out: no kernel, no solver, no UI.
//
// Frame rule. A sketch must not flip or spin when its part is resized or turned, so every choice below is fixed when
// the sketch is placed and stored in the plane reference:
//   normal  n  = the face's outward unit normal, as the kernel reports it (the solid lies on the other side).
//   xAxis      = the world axis X, Y or Z that gives the x direction. It is chosen once, when the sketch is placed: the axis
//                whose projection onto the face plane is longest (on a tie, the first of X, Y, Z). It is stored in the plane
//                reference as a world axis, not a vector, so it cannot change later. A reference without a stored axis
//                (an older one) takes the longest projection of the face's current normal instead.
//   xDir       = the stored axis projected onto the face plane and normalised. On an upright face it takes the sign that makes
//                y point up: seen from outside the part, x runs to the right and y goes up on every wall. A face counts as
//                upright here until it leans so far that y rises less than half as fast as it runs (UPRIGHT).
//   origin     = the foot of the perpendicular from the model origin onto the face plane. A resize in x or y leaves it
//                where it was. A change of height moves it along n, with the face.
//   y          = n x xDir (ADR-006), so the frame is right-handed: xDir x y = n.
// The rule gives the origin planes' frames when the face is one of them. The top face (n = +Z) gives x = +X, y = +Y
// (Top). A face with outward normal -Y gives x = +X, y = +Z (Front). A face with outward normal +X gives x = +Y,
// y = +Z (Right). A face with outward normal -X gives x = -Y, y = +Z, and one with +Y gives x = -X, y = +Z.
//
// Reference rule. A sketch on a face stores the face's provenance key and its fingerprint from when it was picked. On
// every regeneration the key must match exactly (or match an alias from a merge). Nothing else is accepted:
//   - no fingerprint fallback: a face whose key has gone is lost, never replaced by a face that looks similar;
//   - a face whose key names several pieces (a split) is ambiguous, never one of the pieces. The one exception: a split
//     whose pieces all lie in the plane of the piece that keeps the key. A slot cut through the face moves nothing in that
//     plane, so both pieces are the same face for a sketch: the sketch stays on the piece with the key and does not move.
//     A piece that has left the plane (a split that changed the plane) keeps the sketch ambiguous;
//   - a curved face is refused; so is a face that has turned more than TURN_LIMIT_DEGREES from where it was picked (the
//     key still names it, but it has become too different to trust); and so is a stored axis whose projection has become
//     shorter than SHORTEST_AXIS_PROJECTION, because the direction on the face is then no longer reliable.
// Each refusal is a plain sentence, for the sketch's error state and for the interface.

import type { PlaneFrame, V3 } from '../contracts/kernel';
import { SPLIT_SEPARATOR, selectTopo, topoRefTo, type TrackedShape, type TrackedSubshape } from '../provenance/provenance';
import type { Id, PlaneRef, TopoRef, WorldAxis } from '../schema/types';

export type FacePlaneRef = Extract<PlaneRef, { readonly kind: 'face' }>;

export const FACE_ISSUE_CODES = ['FACE_LOST', 'FACE_AMBIGUOUS', 'FACE_NOT_FLAT', 'FACE_CHANGED', 'FACE_AXIS_TOO_SHORT'] as const;
export type FaceIssueCode = (typeof FACE_ISSUE_CODES)[number];

/** A face whose outward normal has turned by more than this, from the one it had when picked, is no longer the same face. */
export const TURN_LIMIT_DEGREES = 60;
const TURN_LIMIT_COS = Math.cos((TURN_LIMIT_DEGREES * Math.PI) / 180);
/** The stored axis must still project onto the face at least this long (unit length is 1). */
export const SHORTEST_AXIS_PROJECTION = 0.5;
/** The z part of a y direction from which a face counts as upright, so that y must point up. */
const UPRIGHT = 0.5;
/** Projections closer than this count as equal, so the tie rule decides. */
const TIE = 1e-9;

const AXIS_VECTOR: Readonly<Record<WorldAxis, V3>> = {
  X: [1, 0, 0],
  Y: [0, 1, 0],
  Z: [0, 0, 1],
};
const AXIS_ORDER: readonly WorldAxis[] = ['X', 'Y', 'Z'];

/** Pieces of a split lie in one plane: the same flat geometry, parallel normals, and the other's centroid on this plane. */
const PLANE_PARALLEL_COS = 1 - 1e-6;
const PLANE_TOLERANCE_MM = 1e-3;
function sharesPlane(a: TrackedSubshape, b: TrackedSubshape): boolean {
  const fa = a.fingerprint;
  const fb = b.fingerprint;
  if (fa.geom !== 'plane' || fb.geom !== 'plane' || !fa.axis || !fb.axis) return false;
  if (!(Math.hypot(fa.axis[0], fa.axis[1], fa.axis[2]) > 0) || !(Math.hypot(fb.axis[0], fb.axis[1], fb.axis[2]) > 0)) return false;
  const n = unit(fa.axis);
  if (Math.abs(dot(n, unit(fb.axis))) < PLANE_PARALLEL_COS) return false;
  const d: V3 = [fb.centroid[0] - fa.centroid[0], fb.centroid[1] - fa.centroid[1], fb.centroid[2] - fa.centroid[2]];
  return Math.abs(dot(d, n)) <= PLANE_TOLERANCE_MM;
}

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function unit(v: V3): V3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!(len > 0)) throw new RangeError('zero-length direction');
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** A world axis projected onto the plane with unit normal `n`: its vector and its length. */
export function projectedAxis(axis: WorldAxis, n: V3): { readonly vec: V3; readonly length: number } {
  const e = AXIS_VECTOR[axis];
  const d = dot(e, n);
  const vec: V3 = [e[0] - d * n[0], e[1] - d * n[1], e[2] - d * n[2]];
  return { vec, length: Math.hypot(vec[0], vec[1], vec[2]) };
}

/**
 * The world axis whose projection onto the plane with normal `normal` is longest. On a tie the first of X, Y, Z wins.
 * Used once, when a sketch is placed, and for references that have no stored axis.
 */
export function chooseXAxis(normal: V3): WorldAxis {
  const n = unit(normal);
  let best: WorldAxis = AXIS_ORDER[0]!;
  let longest = -1;
  for (const axis of AXIS_ORDER) {
    const { length } = projectedAxis(axis, n);
    if (length > longest + TIE) {
      longest = length;
      best = axis;
    }
  }
  return best;
}

/**
 * The frame of a flat face from a point on it, its outward normal and the x axis. The point may be the face's centroid:
 * the centroid of a planar region lies in its plane. Pure: the same inputs always give the same frame.
 */
export function frameOnFace(pointOnPlane: V3, outwardNormal: V3, xAxis?: WorldAxis): PlaneFrame {
  const n = unit(outwardNormal);
  const axis = xAxis ?? chooseXAxis(n);
  const along = unit(projectedAxis(axis, n).vec);
  // The z part of y = n x xDir. Without the turn, a sketch on a left or back wall would stand on its head.
  const rise = n[0] * along[1] - n[1] * along[0];
  const x: V3 = rise < -UPRIGHT ? [-along[0] || 0, -along[1] || 0, -along[2] || 0] : along;
  // The foot of the origin on the plane: the plane is { p : p . n = c } with c = pointOnPlane . n, and origin = c n.
  const c = dot(pointOnPlane, n);
  return { origin: [c * n[0], c * n[1], c * n[2]], xDir: x, normal: n };
}

/** The plain name of a curved surface class, for a sentence. */
function describeCurved(geom: string): string {
  switch (geom) {
    case 'cylinder':
      return 'a cylinder';
    case 'cone':
      return 'a cone';
    case 'sphere':
      return 'a sphere';
    case 'torus':
      return 'a torus';
    default:
      return 'a curved surface';
  }
}

export const FACE_MESSAGES = {
  lost: 'The face this sketch was placed on no longer exists. An earlier change removed it. Undo that change, or place the sketch on another face.',
  ambiguous: 'The face this sketch was placed on has been split into several faces, so it is not clear which one the sketch means. Place the sketch on the face again.',
  notFlat: (geom: string): string => `This sketch is on a curved face (${describeCurved(geom)}), and a sketch needs a flat face. Place it on a flat face instead.`,
  changed: `The face this sketch was placed on has turned more than ${TURN_LIMIT_DEGREES} degrees, or now faces the other way, so it is no longer treated as the same face. Place the sketch on the face again.`,
  axisTooShort: 'The face this sketch was placed on has turned so far that the sketch\'s direction on it is no longer reliable. Place the sketch on the face again.',
  notInBody: 'That face is not part of this body.',
  sharedName: 'Two faces of this body share one name, so the sketch cannot tell them apart.',
  noDirection: 'The kernel did not report the direction of this face.',
} as const;

export type FaceResolution =
  | { readonly ok: true; readonly face: TrackedSubshape; readonly frame: PlaneFrame; readonly xAxis: WorldAxis }
  | { readonly ok: false; readonly code: FaceIssueCode; readonly message: string };

/**
 * Finds the face a stored reference names, by provenance key only, and checks that it is still the same flat face. Never
 * chooses between candidates: anything other than one exact match is a refusal. `xAxis` is the axis stored when the
 * sketch was placed; without it the x direction follows the face's current normal.
 */
export function resolveFaceForSketch(ref: TopoRef, body: TrackedShape, xAxis?: WorldAxis): FaceResolution {
  const faces = body.items.filter((i) => i.kind === 'face');
  // ADR-019: a face chosen by a rule must be exactly one face.
  // Several faces that lie in one plane are one answer: a sketch plane has no edges, so every piece gives the same sketch.
  const onePlane = (list: readonly TrackedSubshape[]): boolean => list.every((i) => i.fingerprint.geom === 'plane' && sharesPlane(list[0]!, i));
  const chosen = ref.query?.kind === 'select' ? selectTopo('face', ref.query, body) : undefined;
  if (chosen && chosen.length === 0) return { ok: false, code: 'FACE_LOST', message: `No face matches ${ref.key}.` };
  if (chosen && chosen.length > 1 && !onePlane(chosen.map((i) => faces.find((f) => f.index === i)!))) return { ok: false, code: 'FACE_AMBIGUOUS', message: `${ref.key} matches ${chosen.length} faces, and a plane needs exactly one.` };
  const exact = chosen ? faces.filter((i) => i.index === chosen[0]) : faces.filter((i) => i.key === ref.key);
  let found: TrackedSubshape | undefined;
  const byProgram = ref.fingerprint.geom === 'unknown';
  if (exact.length > 1 && !(byProgram && onePlane(exact))) return { ok: false, code: 'FACE_AMBIGUOUS', message: FACE_MESSAGES.ambiguous };
  if (exact.length > 0) found = exact[0];
  if (found === undefined) {
    const alias = body.aliases.get(ref.key);
    if (alias !== undefined) found = faces.find((i) => i.index === alias);
  }
  if (found === undefined) {
    const pieces = faces.filter((i) => i.key.startsWith(ref.key + SPLIT_SEPARATOR));
    const aliasPieces = [...body.aliases.keys()].some((k) => k.startsWith(ref.key + SPLIT_SEPARATOR));
    if (pieces[0] && !aliasPieces && byProgram && onePlane(pieces)) found = pieces[0];
    else if (pieces.length > 0 || aliasPieces) return { ok: false, code: 'FACE_AMBIGUOUS', message: FACE_MESSAGES.ambiguous };
    else return { ok: false, code: 'FACE_LOST', message: FACE_MESSAGES.lost };
  }
  if (found.key === ref.key) {
    // The piece that keeps the key is the face only while every other piece of the split lies in its plane (see above).
    const pieces = faces.filter((i) => i.key.startsWith(ref.key + SPLIT_SEPARATOR));
    const keyPiece = found;
    if (pieces.some((piece) => !sharesPlane(keyPiece, piece))) {
      return { ok: false, code: 'FACE_AMBIGUOUS', message: FACE_MESSAGES.ambiguous };
    }
  }

  const geom = found.fingerprint.geom;
  if (geom !== 'plane') return { ok: false, code: 'FACE_NOT_FLAT', message: FACE_MESSAGES.notFlat(geom) };
  const now = found.fingerprint.axis;
  if (!now || !(Math.hypot(now[0], now[1], now[2]) > 0)) return { ok: false, code: 'FACE_NOT_FLAT', message: FACE_MESSAGES.noDirection };
  const normal = unit(now);
  const before = ref.fingerprint.axis;
  if (before && Math.hypot(before[0], before[1], before[2]) > 0 && dot(unit(before), normal) < TURN_LIMIT_COS) {
    return { ok: false, code: 'FACE_CHANGED', message: FACE_MESSAGES.changed };
  }
  const axis = xAxis ?? chooseXAxis(normal);
  if (projectedAxis(axis, normal).length < SHORTEST_AXIS_PROJECTION) {
    return { ok: false, code: 'FACE_AXIS_TOO_SHORT', message: FACE_MESSAGES.axisTooShort };
  }
  return { ok: true, face: found, frame: frameOnFace(found.fingerprint.centroid, normal, axis), xAxis: axis };
}

export type FaceSketchOffer =
  | {
      readonly ok: true;
      /** The plane to store in a sketch feature. It names the body, the face's provenance key and the chosen x axis. */
      readonly plane: FacePlaneRef;
      /** The frame the sketch will have, as the rule above gives it now. */
      readonly frame: PlaneFrame;
      readonly faceKey: string;
    }
  | {
      readonly ok: false;
      readonly code: 'NOT_IN_BODY' | 'SHARED_NAME' | FaceIssueCode;
      /** A sentence for the user: why a sketch cannot go on this face. */
      readonly reason: string;
    };

/**
 * For the interface: can a sketch go on this picked face, what is the stable reference, and what is the frame. `body`
 * is the body state the user picked on (its id and tracked sub-shapes); `faceIndex` is the picked face's position.
 * The x axis is chosen here, once, and stored in the reference. The offer is only made when that reference resolves to
 * the same face right now.
 */
export function sketchOnFace(body: { readonly bodyId: Id; readonly tracked: TrackedShape }, faceIndex: number): FaceSketchOffer {
  const item = body.tracked.items.find((i) => i.kind === 'face' && i.index === faceIndex);
  if (!item) return { ok: false, code: 'NOT_IN_BODY', reason: FACE_MESSAGES.notInBody };
  if (body.tracked.items.filter((i) => i.kind === 'face' && i.key === item.key).length > 1) {
    return { ok: false, code: 'SHARED_NAME', reason: FACE_MESSAGES.sharedName };
  }
  if (item.fingerprint.geom !== 'plane') return { ok: false, code: 'FACE_NOT_FLAT', reason: FACE_MESSAGES.notFlat(item.fingerprint.geom) };
  const normal = item.fingerprint.axis;
  if (!normal || !(Math.hypot(normal[0], normal[1], normal[2]) > 0)) return { ok: false, code: 'FACE_NOT_FLAT', reason: FACE_MESSAGES.noDirection };
  const ref = topoRefTo(body.tracked, 'face', faceIndex);
  if (!ref) return { ok: false, code: 'NOT_IN_BODY', reason: FACE_MESSAGES.notInBody };
  const xAxis = chooseXAxis(normal);
  const check = resolveFaceForSketch(ref, body.tracked, xAxis);
  if (!check.ok) return { ok: false, code: check.code, reason: check.message };
  const plane: FacePlaneRef = { kind: 'face', target: body.bodyId, face: ref, xAxis };
  return { ok: true, plane, frame: check.frame, faceKey: item.key };
}

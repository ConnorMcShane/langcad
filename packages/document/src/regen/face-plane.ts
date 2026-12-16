// Sketch planes on a flat face of a body. Pure data in, pure data out: no kernel, no solver, no UI.
//
// Frame rule. A sketch must not flip or spin when its part is resized, so every choice below depends on the face's
// plane and never on its extent:
//   normal  n  = the face's outward unit normal, as the kernel reports it (the solid lies on the other side).
//   xDir       = the world axis X, Y or Z whose projection onto the face plane is longest, projected and normalised.
//                On a tie the first of X, Y, Z wins. A resize keeps n, so xDir does not change.
//   origin     = the foot of the perpendicular from the model origin onto the face plane. A resize in x or y leaves it
//                where it was. A change of height moves it along n, with the face.
//   y          = n x xDir (ADR-006), so the frame is right-handed: xDir x y = n.
// The rule gives the origin planes' frames when the face is one of them. The top face (n = +Z) gives x = +X, y = +Y
// (Top). A face with outward normal -Y gives x = +X, y = +Z (Front). A face with outward normal +X gives x = +Y,
// y = +Z (Right).
//
// Reference rule. A sketch on a face stores the face's provenance key and its fingerprint from when it was picked. On
// every regeneration the key must match exactly (or match an alias from a merge). Nothing else is accepted:
//   - no fingerprint fallback: a face whose key has gone is lost, never replaced by a face that looks similar;
//   - a face whose key names several pieces (a split) is ambiguous, never one of the pieces;
//   - a curved face is refused, and so is a flat face whose outward normal has turned (the key now names another face).
// Each refusal is a plain sentence, for the sketch's error state and for the interface.

import type { PlaneFrame, V3 } from '../contracts/kernel';
import { SPLIT_SEPARATOR, topoRefTo, type TrackedShape, type TrackedSubshape } from '../provenance/provenance';
import type { Id, PlaneRef, TopoRef } from '../schema/types';

export type FacePlaneRef = Extract<PlaneRef, { readonly kind: 'face' }>;

export const FACE_ISSUE_CODES = ['FACE_LOST', 'FACE_AMBIGUOUS', 'FACE_NOT_FLAT', 'FACE_CHANGED'] as const;
export type FaceIssueCode = (typeof FACE_ISSUE_CODES)[number];

/** Cosine below which a stored outward normal and the current one count as different directions. */
const SAME_DIRECTION = 1 - 1e-6;
/** Projections closer than this count as equal, so the tie rule decides. */
const TIE = 1e-9;

const WORLD_AXES: readonly V3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function unit(v: V3): V3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!(len > 0)) throw new RangeError('zero-length direction');
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * The frame of a flat face from a point on it and its outward normal. The point may be the face's centroid: the
 * centroid of a planar region lies in its plane. Pure: the same plane always gives the same frame.
 */
export function frameOnFace(pointOnPlane: V3, outwardNormal: V3): PlaneFrame {
  const n = unit(outwardNormal);
  let xDir: V3 | undefined;
  let longest = -1;
  for (const axis of WORLD_AXES) {
    const d = dot(axis, n);
    const p: V3 = [axis[0] - d * n[0], axis[1] - d * n[1], axis[2] - d * n[2]];
    const len = Math.hypot(p[0], p[1], p[2]);
    if (len > longest + TIE) {
      longest = len;
      xDir = p;
    }
  }
  const x = unit(xDir!);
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
  changed: 'The face this sketch was placed on now faces another way, so it is no longer the same face. Place the sketch on the face again.',
  notInBody: 'That face is not part of this body.',
  sharedName: 'Two faces of this body share one name, so the sketch cannot tell them apart.',
  noDirection: 'The kernel did not report the direction of this face.',
} as const;

export type FaceResolution =
  | { readonly ok: true; readonly face: TrackedSubshape; readonly frame: PlaneFrame }
  | { readonly ok: false; readonly code: FaceIssueCode; readonly message: string };

/**
 * Finds the face a stored reference names, by provenance key only, and checks that it is still the same flat face. Never
 * chooses between candidates: anything other than one exact match is a refusal.
 */
export function resolveFaceForSketch(ref: TopoRef, body: TrackedShape): FaceResolution {
  const faces = body.items.filter((i) => i.kind === 'face');
  const exact = faces.filter((i) => i.key === ref.key);
  let found: TrackedSubshape | undefined;
  if (exact.length > 1) return { ok: false, code: 'FACE_AMBIGUOUS', message: FACE_MESSAGES.ambiguous };
  if (exact.length === 1) found = exact[0];
  if (found === undefined) {
    const alias = body.aliases.get(ref.key);
    if (alias !== undefined) found = faces.find((i) => i.index === alias);
  }
  if (found === undefined) {
    const pieces = faces.filter((i) => i.key.startsWith(ref.key + SPLIT_SEPARATOR));
    if (pieces.length > 0) return { ok: false, code: 'FACE_AMBIGUOUS', message: FACE_MESSAGES.ambiguous };
    return { ok: false, code: 'FACE_LOST', message: FACE_MESSAGES.lost };
  }

  const geom = found.fingerprint.geom;
  if (geom !== 'plane') return { ok: false, code: 'FACE_NOT_FLAT', message: FACE_MESSAGES.notFlat(geom) };
  const now = found.fingerprint.axis;
  if (!now || !(Math.hypot(now[0], now[1], now[2]) > 0)) return { ok: false, code: 'FACE_NOT_FLAT', message: FACE_MESSAGES.noDirection };
  const before = ref.fingerprint.axis;
  if (before && Math.hypot(before[0], before[1], before[2]) > 0 && dot(unit(before), unit(now)) < SAME_DIRECTION) {
    return { ok: false, code: 'FACE_CHANGED', message: FACE_MESSAGES.changed };
  }
  return { ok: true, face: found, frame: frameOnFace(found.fingerprint.centroid, now) };
}

export type FaceSketchOffer =
  | {
      readonly ok: true;
      /** The plane to store in a sketch feature. It names the body and the face's provenance key, never a kernel index. */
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
 * The offer is only made when the reference it returns resolves to the same face right now.
 */
export function sketchOnFace(body: { readonly bodyId: Id; readonly tracked: TrackedShape }, faceIndex: number): FaceSketchOffer {
  const item = body.tracked.items.find((i) => i.kind === 'face' && i.index === faceIndex);
  if (!item) return { ok: false, code: 'NOT_IN_BODY', reason: FACE_MESSAGES.notInBody };
  if (body.tracked.items.filter((i) => i.kind === 'face' && i.key === item.key).length > 1) {
    return { ok: false, code: 'SHARED_NAME', reason: FACE_MESSAGES.sharedName };
  }
  if (item.fingerprint.geom !== 'plane') return { ok: false, code: 'FACE_NOT_FLAT', reason: FACE_MESSAGES.notFlat(item.fingerprint.geom) };
  const ref = topoRefTo(body.tracked, 'face', faceIndex);
  if (!ref) return { ok: false, code: 'NOT_IN_BODY', reason: FACE_MESSAGES.notInBody };
  const check = resolveFaceForSketch(ref, body.tracked);
  if (!check.ok) return { ok: false, code: check.code, reason: check.message };
  const plane: FacePlaneRef = { kind: 'face', target: body.bodyId, face: ref };
  return { ok: true, plane, frame: check.frame, faceKey: item.key };
}

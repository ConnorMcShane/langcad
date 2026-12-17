// The offset-plane dialog's rules, without React: how the distance text and the flip make one expression, and which
// planes a new one can start from. The document decides what is valid; these only shape what the dialog sends.

import type { ModelDocument, OriginPlane, PlaneRef, ReferencePlaneFeature } from '@cad/document';
import { REFERENCE_PLANES } from '../../model/reference-geometry';

/** A flipped distance is the negated expression: the plane lies on the other side of its base. */
export function distanceExpr(text: string, flip: boolean): string {
  const t = text.trim();
  return flip ? `-(${t})` : t;
}

/** The distance text and flip a stored expression shows. "-(x)" is a flip of "x"; anything else is not flipped. */
export function readDistance(expr: string): { readonly text: string; readonly flip: boolean } {
  const trimmed = expr.trim();
  if (trimmed.startsWith('-(') && trimmed.endsWith(')')) {
    // The bracket opened after the minus must close at the very end, or the expression is not one flip.
    let depth = 0;
    for (let i = 1; i < trimmed.length; i++) {
      if (trimmed[i] === '(') depth++;
      else if (trimmed[i] === ')') depth--;
      if (depth === 0) return i === trimmed.length - 1 ? { text: trimmed.slice(2, -1).trim(), flip: true } : { text: trimmed, flip: false };
    }
  }
  return { text: trimmed, flip: false };
}

/** The base a plane can start from besides a face: the origin planes, and offset planes built before this one. */
export interface BaseChoice {
  readonly key: string;
  readonly label: string;
  readonly plane: PlaneRef;
}

export function baseChoices(builtBefore: readonly ReferencePlaneFeature[]): BaseChoice[] {
  const origins: BaseChoice[] = REFERENCE_PLANES.map((p) => ({ key: `origin:${p.plane}`, label: p.label, plane: { kind: 'origin', plane: p.plane } }));
  const offsets: BaseChoice[] = builtBefore.map((f) => ({ key: `ref:${f.id}`, label: f.name, plane: { kind: 'referencePlane', featureId: f.id } }));
  return [...origins, ...offsets];
}

/** The key of a base: the choice it matches, or null for a face (which is not in the list). */
export function baseKey(plane: PlaneRef): string | null {
  if (plane.kind === 'origin') return `origin:${plane.plane}`;
  if (plane.kind === 'referencePlane') return `ref:${plane.featureId}`;
  return null;
}

/** The origin axes, by letter. Each lies along one world direction. */
export const ORIGIN_LETTERS = ['X', 'Y', 'Z'] as const;
export type OriginLetter = (typeof ORIGIN_LETTERS)[number];

/** The normal of each origin plane. Top (XY) has Z; Front (XZ) has Y; Right (YZ) has X. */
const ORIGIN_NORMAL: Record<OriginPlane, readonly number[]> = { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] };

/**
 * The normal of a base plane when the dialog knows it: an origin plane, a reference plane's frame, or a flat face's
 * normal from its topology reference. Null when it is not known.
 */
export function baseNormal(base: PlaneRef, frames: ReadonlyMap<string, { readonly normal: readonly number[] }>): readonly number[] | null {
  if (base.kind === 'origin') return ORIGIN_NORMAL[base.plane];
  if (base.kind === 'referencePlane') return frames.get(base.featureId)?.normal ?? null;
  return base.face.fingerprint.axis ?? null;
}

/** Whether an origin axis lies in a base with this normal, that is, it is perpendicular to the normal. Unknown base: yes. */
export function originAxisFits(normal: readonly number[] | null, letter: OriginLetter): boolean {
  if (normal === null) return true;
  return Math.abs(normal[ORIGIN_LETTERS.indexOf(letter)] ?? 0) < 1e-6;
}

/** The origin axis a new angled plane starts with: the first one that lies in its base (X for Top and Front, Y for Right). */
export function defaultOriginAxis(normal: readonly number[] | null): OriginLetter {
  return ORIGIN_LETTERS.find((l) => originAxisFits(normal, l)) ?? 'X';
}

/**
 * Why a picked edge or face cannot be the axis, in plain words, or null when it can. The domain turns about a straight
 * or circular edge, and about a cylinder or cone face. `geom` is the kernel's geometry class for the pick.
 */
export function axisPickRefusal(kind: 'edge' | 'face', geom: string): string | null {
  if (kind === 'edge') {
    if (geom === 'line' || geom === 'circle') return null;
    return 'That edge is neither straight nor circular, so it gives no axis. Click a straight edge, a circular edge, or a cylinder or cone face.';
  }
  if (geom === 'cylinder' || geom === 'cone') return null;
  if (geom === 'plane') return 'That face is flat, so it gives no axis. Click a straight edge, a circular edge, or a cylinder or cone face.';
  return 'That face is not a cylinder or cone, so it gives no axis. Click a straight edge, a circular edge, or a cylinder or cone face.';
}

/** A plane's failure from the document, in plain words: the plane's name in front is dropped and the sentence is capitalised. */
export function plainPlaneReason(message: string): string {
  const text = message.replace(/^plane "[^"]*":\s*/i, '').trim();
  if (text === '') return 'The plane cannot be built.';
  return `${text.charAt(0).toUpperCase()}${text.slice(1).replace(/\.?$/, '.')}`;
}

/** The words for a plane held back by the features above it. */
export function blockedWords(because: readonly string[], doc: ModelDocument): string {
  const names = because
    .filter((n) => n.startsWith('f:'))
    .map((n) => doc.features.find((x) => x.id === n.slice(2))?.name)
    .filter((n): n is string => n !== undefined);
  return names.length > 0 ? `Blocked by ${names.join(', ')}. This plane cannot build until the feature above it is fixed.` : 'Blocked by a feature above it. This plane cannot build until that feature is fixed.';
}

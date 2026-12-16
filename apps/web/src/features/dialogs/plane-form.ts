// The offset-plane dialog's rules, without React: how the distance text and the flip make one expression, and which
// planes a new one can start from. The document decides what is valid; these only shape what the dialog sends.

import type { PlaneRef, ReferencePlaneFeature } from '@cad/document';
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

// The Thicken and Draft dialogs' drafts (P8-04). Both act on faces picked in the view, as Shell does: the body is the one the
// faces are on, and the faces are kept as face references (ADR-012), never as positions. Thicken walls the faces outward or
// inward by a thickness. Draft tilts them by an angle about a pull direction, holding them still at a neutral plane (ADR-015).
// The builders turn a draft and the picks into the stored step; the dialog previews and commits it through the same modelling
// controller as every other feature, so the assistant and the UI add the same step. The engine refuses what it cannot build,
// and its refusals are shown as they are, in words.

import type { AxisRef, DraftFeature, PlaneRef, ThickenFeature, TopoRef } from '@cad/document';
import { ANGLE } from '@cad/document';
import { bodyOfPicks, checkScalar, fail, nameCheck, positiveLength, type BuildContext, type BuildResult, type FieldErrors, type Pick } from './feature-forms';
import type { TransformAxis } from './transform-forms';

export type ThickenDirection = 'outward' | 'inward';

export interface ThickenDraft {
  readonly kind: 'thicken';
  readonly name: string;
  /** The wall's thickness as typed: a length, above zero. */
  readonly thickness: string;
  readonly direction: ThickenDirection;
}

export interface TiltDraft {
  readonly kind: 'draft';
  readonly name: string;
  /** The pull direction, an origin axis. Null keeps the edge or cylinder axis stored in `keptPull` (see transform-forms). */
  readonly pull: TransformAxis | null;
  readonly keptPull?: AxisRef;
  /** The neutral plane: an origin plane, or a reference plane from the feature list. Faces stay still where they meet it. */
  readonly neutral: PlaneRef;
  /** The draft angle as typed: an angle, above zero. */
  readonly angle: string;
}

/** A new thicken: 1 mm outward. The faces come from the view. */
export function defaultThickenDraft(name: string): ThickenDraft {
  return { kind: 'thicken', name, thickness: '1 mm', direction: 'outward' };
}

/** A new draft: a 5 degree draft about Z, held at the XY plane. The faces come from the view. */
export function defaultTiltDraft(name: string): TiltDraft {
  return { kind: 'draft', name, pull: 'Z', neutral: { kind: 'origin', plane: 'XY' }, angle: '5 deg' };
}

/** The draft that reproduces a stored thicken, for editing it. */
export function draftFromThicken(f: ThickenFeature): ThickenDraft {
  return { kind: 'thicken', name: f.name, thickness: f.thickness.expr, direction: f.direction };
}

/** The draft that reproduces a stored draft. An origin pull axis is shown as X, Y or Z; an edge or cylinder axis is kept. */
export function draftFromTilt(f: DraftFeature): TiltDraft {
  const origin = f.pull.kind === 'originAxis' ? f.pull.axis : null;
  return {
    kind: 'draft',
    name: f.name,
    pull: origin,
    keptPull: origin ? undefined : f.pull,
    neutral: f.neutral,
    angle: f.angle.expr,
  };
}

/**
 * The face references of the picks, in pick order, or undefined when there are none or one is no longer on the model. The
 * body choice has already said when there are no faces; a missing face is said beside the faces field, never replaced.
 */
function faceRefsOf(picks: readonly Pick[], ctx: BuildContext, errors: FieldErrors): TopoRef[] | undefined {
  if (picks.length === 0 || errors.faces) return undefined;
  const resolved = picks.map((p) => ctx.refOf(p, 'face'));
  if (resolved.some((r) => r === undefined)) {
    errors.faces = 'One of the faces is no longer on the model. Pick it again.';
    return undefined;
  }
  return resolved as TopoRef[];
}

/** Builds the thicken step: the picked faces of one body, a thickness above zero, outward or inward. */
export function buildThicken(d: ThickenDraft, picks: readonly Pick[], ctx: BuildContext): BuildResult<ThickenFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  const target = bodyOfPicks(picks, errors, 'faces', 'face');
  const t = positiveLength(d.thickness, ctx.env);
  if (!t.ok) errors.thickness = t.message;
  const faces = faceRefsOf(picks, ctx, errors);
  if (Object.keys(errors).length > 0 || target === undefined || faces === undefined || !t.ok) return fail(errors);
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'thicken',
      suppressed: false,
      target,
      faces,
      thickness: { expr: t.expr },
      direction: d.direction,
    },
  };
}

/**
 * Builds the draft step: the picked faces of one body, tilted by an angle above zero about the pull direction and held at the
 * neutral plane. The pull is an origin axis (or the kept axis); the neutral plane is chosen by the dialog.
 */
export function buildTilt(d: TiltDraft, picks: readonly Pick[], ctx: BuildContext): BuildResult<DraftFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  const target = bodyOfPicks(picks, errors, 'faces', 'face');
  const pull: AxisRef | null = d.pull !== null ? { kind: 'originAxis', axis: d.pull } : (d.keptPull ?? null);
  if (pull === null) errors.axis = 'Choose the pull direction: X, Y or Z through the model origin.';
  const angle = checkScalar(d.angle, ANGLE, ctx.env);
  let angleExpr: string | undefined;
  if (!angle.ok) errors.angle = angle.message;
  else if (!(angle.value > 0)) errors.angle = 'Enter an angle greater than 0.';
  else angleExpr = angle.expr;
  const faces = faceRefsOf(picks, ctx, errors);
  if (Object.keys(errors).length > 0 || target === undefined || faces === undefined || pull === null || angleExpr === undefined) return fail(errors);
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'draft',
      suppressed: false,
      target,
      faces,
      pull,
      neutral: d.neutral,
      angle: { expr: angleExpr },
    },
  };
}

/** One line of what the thicken will do, for the result section. */
export function thickenSummary(d: ThickenDraft, faceCount: number, bodyName: string): string {
  const thickness = d.thickness.trim() || '0 mm';
  const faces = faceCount === 1 ? '1 face' : `${faceCount} faces`;
  return `Thicken ${faces} of ${bodyName} ${d.direction} by ${thickness}.`;
}

/** One line of what the draft will do, for the result section. */
export function tiltSummary(d: TiltDraft, faceCount: number, bodyName: string, neutralName: string): string {
  const axis = d.pull !== null ? `${d.pull} axis` : 'the kept axis';
  const faces = faceCount === 1 ? '1 face' : `${faceCount} faces`;
  return `Draft ${faces} of ${bodyName} by ${d.angle.trim() || '0 deg'} about the ${axis}, held at ${neutralName}.`;
}

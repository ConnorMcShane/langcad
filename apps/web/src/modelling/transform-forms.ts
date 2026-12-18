// The Move, Rotate and Scale dialogs' drafts (P8-03). Each is one step on a body: the body it changes, the dimensions, and
// whether the result is a copy (the original stays and the moved body is a new body, ADR-015). The builders turn a draft into
// the stored step; the dialog previews and commits it through the same modelling controller as every other feature, so the
// assistant and the UI add the same step. Lengths are checked with checkScalar (a bare number is mm), angles keep their unit
// ("90 deg" is stored and the engine reads it in radians), and the factor is a plain number above zero.

import type { AxisRef, Id, MoveFeature, RotateFeature, ScaleFeature } from '@cad/document';
import { ANGLE, DIMENSIONLESS, LENGTH } from '@cad/document';
import { checkScalar, fail, nameCheck, type BuildContext, type BuildResult, type FieldErrors } from './feature-forms';

export type TransformAxis = 'X' | 'Y' | 'Z';

export interface MoveDraft {
  readonly kind: 'move';
  readonly name: string;
  /** The body that moves. Empty until one is chosen. */
  readonly target: Id | '';
  readonly x: string;
  readonly y: string;
  readonly z: string;
  readonly copy: boolean;
}

export interface RotateDraft {
  readonly kind: 'rotate';
  readonly name: string;
  readonly target: Id | '';
  /** An origin axis, or null when the rotation keeps an edge or cylinder axis that was stored (see `keptAxis`). */
  readonly axis: TransformAxis | null;
  /** The edge, cylinder or sketch-line axis of a stored rotate, kept when no origin axis is chosen. A sketch line is picked in the view (P8-06). */
  readonly keptAxis?: AxisRef;
  readonly angle: string;
  readonly copy: boolean;
}

export interface ScaleDraft {
  readonly kind: 'scale';
  readonly name: string;
  readonly target: Id | '';
  readonly factor: string;
  readonly copy: boolean;
}

export const TRANSFORM_AXES: readonly TransformAxis[] = ['X', 'Y', 'Z'];

export function defaultMoveDraft(name: string, firstBody: Id | ''): MoveDraft {
  return { kind: 'move', name, target: firstBody, x: '0 mm', y: '0 mm', z: '0 mm', copy: false };
}

export function defaultRotateDraft(name: string, firstBody: Id | ''): RotateDraft {
  return { kind: 'rotate', name, target: firstBody, axis: 'Z', angle: '90 deg', copy: false };
}

export function defaultScaleDraft(name: string, firstBody: Id | ''): ScaleDraft {
  return { kind: 'scale', name, target: firstBody, factor: '2', copy: false };
}

/** The draft that reproduces a stored move, for editing it. */
export function draftFromMove(f: MoveFeature): MoveDraft {
  return { kind: 'move', name: f.name, target: f.target, x: f.offset.x.expr, y: f.offset.y.expr, z: f.offset.z.expr, copy: f.copy };
}

/** The draft that reproduces a stored rotate. An origin axis is shown as X, Y or Z; an edge or cylinder axis is kept as it is. */
export function draftFromRotate(f: RotateFeature): RotateDraft {
  const origin = f.axis.kind === 'originAxis' ? f.axis.axis : null;
  return {
    kind: 'rotate',
    name: f.name,
    target: f.target,
    axis: origin,
    keptAxis: origin ? undefined : f.axis,
    angle: f.angle.expr,
    copy: f.copy,
  };
}

/** The draft that reproduces a stored scale, for editing it. */
export function draftFromScale(f: ScaleFeature): ScaleDraft {
  return { kind: 'scale', name: f.name, target: f.target, factor: f.factor.expr, copy: f.copy };
}

/** Builds the move step: a body, an offset of three lengths (any sign, zero allowed), and copy or not. */
export function buildMove(d: MoveDraft, ctx: BuildContext): BuildResult<MoveFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.target === '') errors.target = 'Choose the body to move: tick it in the list.';
  const x = checkScalar(d.x, LENGTH, ctx.env);
  const y = checkScalar(d.y, LENGTH, ctx.env);
  const z = checkScalar(d.z, LENGTH, ctx.env);
  for (const c of [x, y, z]) if (!c.ok && !errors.offset) errors.offset = c.message;
  if (Object.keys(errors).length > 0 || d.target === '' || !x.ok || !y.ok || !z.ok) return fail(errors);
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'move',
      suppressed: false,
      target: d.target,
      offset: { x: { expr: x.expr }, y: { expr: y.expr }, z: { expr: z.expr } },
      copy: d.copy,
    },
  };
}

/**
 * Builds the rotate step: a body, an axis (an origin axis, or a kept edge or cylinder axis), an angle in degrees (stored
 * with its unit; the engine reads it in radians) and copy or not. Any sign; zero is no turn.
 */
export function buildRotate(d: RotateDraft, ctx: BuildContext): BuildResult<RotateFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.target === '') errors.target = 'Choose the body to rotate: tick it in the list.';
  const axis: AxisRef | null = d.axis !== null ? { kind: 'originAxis', axis: d.axis } : (d.keptAxis ?? null);
  if (axis === null) errors.axis = 'Choose the axis: X, Y or Z through the model origin.';
  const angle = checkScalar(d.angle, ANGLE, ctx.env);
  if (!angle.ok) errors.angle = angle.message;
  if (Object.keys(errors).length > 0 || d.target === '' || axis === null || !angle.ok) return fail(errors);
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'rotate',
      suppressed: false,
      target: d.target,
      axis,
      angle: { expr: angle.expr },
      copy: d.copy,
    },
  };
}

/** Builds the scale step: a body, a uniform factor above zero about the model origin, and copy or not. */
export function buildScale(d: ScaleDraft, ctx: BuildContext): BuildResult<ScaleFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.target === '') errors.target = 'Choose the body to scale: tick it in the list.';
  const factor = scaleFactorCheck(d.factor, ctx);
  if (!factor.ok) errors.factor = factor.message;
  if (Object.keys(errors).length > 0 || d.target === '' || !factor.ok) return fail(errors);
  return {
    ok: true,
    feature: { id: ctx.featureId, name: d.name.trim(), kind: 'scale', suppressed: false, target: d.target, factor: { expr: factor.expr }, copy: d.copy },
  };
}

/** The factor: a plain number (or a parameter of plain number) above zero. Units are refused with a sentence that says what to type. */
export function scaleFactorCheck(text: string, ctx: BuildContext): { ok: true; expr: string; value: number } | { ok: false; message: string } {
  const c = checkScalar(text, DIMENSIONLESS, ctx.env);
  if (!c.ok) return { ok: false, message: 'The factor must be a plain number greater than zero, such as 2. A factor of 1 keeps the size.' };
  if (!(c.value > 0)) return { ok: false, message: 'The factor must be greater than zero. A factor of 1 keeps the size.' };
  return { ok: true, expr: c.expr, value: c.value };
}

/** One line of what the move will do, for the result section. */
export function moveSummary(d: MoveDraft, targetName: string): string {
  const copy = d.copy ? ', as a copy' : '';
  return `Move ${targetName} by ${d.x.trim() || '0 mm'}, ${d.y.trim() || '0 mm'} and ${d.z.trim() || '0 mm'} along X, Y and Z${copy}.`;
}

/** One line of what the rotate will do. `lineWords` names a sketch line axis ("the line of Sketch 1"); other kept axes read "the kept axis". */
export function rotateSummary(d: RotateDraft, targetName: string, lineWords?: string): string {
  const axis = d.axis !== null ? `the ${d.axis} axis` : (lineWords ?? 'the kept axis');
  return `Turn ${targetName} by ${d.angle.trim() || '0 deg'} about ${axis}${d.copy ? ', as a copy' : ''}.`;
}

/** One line of what the scale will do. */
export function scaleSummary(d: ScaleDraft, targetName: string): string {
  return `Scale ${targetName} by ${d.factor.trim() || '1'} about the model origin${d.copy ? ', as a copy' : ''}.`;
}

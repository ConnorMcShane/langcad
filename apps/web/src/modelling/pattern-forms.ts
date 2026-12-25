// The draft, the build and the field mapping of a pattern and of a mirror (P4-02). Pure TypeScript with no React. A pattern
// repeats features (or a whole body) in a line or around an axis; a mirror reflects them in a plane. The axis of a pattern
// is an origin axis, a straight edge, or a round face; the plane of a mirror is an origin plane, a flat face, or a
// reference plane. Picks are the viewport's topology picks, turned into references here, against the input body.

import { ANGLE as ANGLE_DIM, DIMENSIONLESS, type AxisRef, type Feature, type Id, type PatternFeature, type PlaneRef, type TopoRef } from '@cad/document';
import { checkScalar, fail, nameCheck, positiveLength, type BuildContext, type BuildResult, type FieldErrors } from './feature-forms';

/** A topology pick of the input body, with the surface or curve kind the viewport reported for it. */
export interface AxisPick {
  readonly bodyId: Id;
  readonly index: number;
  readonly key: string;
  readonly topo: 'edge' | 'face';
  /** For a face: its surface type ("plane", "cylinder", ...). For an edge: its curve type ("line", "circle", ...). */
  readonly shape: string;
}

/**
 * Where a pattern's axis comes from: one of the origin's axes, a picked edge or round face, or nothing picked yet. The
 * dialog makes it from the draft's mode and the pick, and the builder refuses 'none' with a sentence.
 */
export type AxisChoice = { readonly kind: 'origin'; readonly axis: 'X' | 'Y' | 'Z' } | { readonly kind: 'pick'; readonly pick: AxisPick } | { readonly kind: 'none' };

/** Where a mirror's plane comes from: an origin plane, a reference plane, a picked flat face, or nothing picked yet. */
export type PlaneChoice =
  | { readonly kind: 'origin'; readonly plane: 'XY' | 'YZ' | 'XZ' }
  | { readonly kind: 'referencePlane'; readonly featureId: Id }
  | { readonly kind: 'face'; readonly pick: AxisPick }
  | { readonly kind: 'none' };

export type PatternMethod = 'linear' | 'circular';

/** The dialog's values for a pattern. `seeds` are the features chosen from the list; faces picked add theirs when built. */
export interface PatternDraft {
  readonly kind: 'pattern';
  readonly name: string;
  readonly method: PatternMethod;
  /** True repeats the whole body; false repeats the features in `seeds` and the faces picked. */
  readonly whole: boolean;
  readonly seeds: readonly Id[];
  readonly target: Id | '';
  /** 'origin' uses originAxis; 'pick' uses the edge or round face picked in the view. */
  readonly axisMode: 'origin' | 'pick';
  readonly originAxis: 'X' | 'Y' | 'Z';
  readonly count: string;
  readonly spacing: string;
  readonly angle: string;
  readonly fullCircle: boolean;
}

export interface MirrorDraft {
  readonly kind: 'mirror';
  readonly name: string;
  readonly whole: boolean;
  readonly seeds: readonly Id[];
  readonly target: Id | '';
  /** 'origin' uses originPlane, 'referencePlane' uses referenceId, 'face' uses the flat face picked in the view. */
  readonly planeMode: 'origin' | 'referencePlane' | 'face';
  readonly originPlane: 'XY' | 'YZ' | 'XZ';
  readonly referenceId: Id | '';
  readonly join: boolean;
}

export const FULL_TURN = '360 deg';

export function defaultPatternDraft(name: string, target: Id | ''): PatternDraft {
  return {
    kind: 'pattern',
    name,
    method: 'linear',
    whole: false,
    seeds: [],
    target,
    axisMode: 'origin',
    originAxis: 'X',
    count: '3',
    spacing: '10 mm',
    angle: FULL_TURN,
    fullCircle: true,
  };
}

export function defaultMirrorDraft(name: string, target: Id | ''): MirrorDraft {
  return { kind: 'mirror', name, whole: false, seeds: [], target, planeMode: 'origin', originPlane: 'YZ', referenceId: '', join: true };
}

/** The draft that reproduces a stored pattern (the axis picks are restored by the dialog from the stored references). */
export function draftFromPattern(f: PatternFeature, name: string): PatternDraft | null {
  const spec = f.spec;
  if (spec.type === 'mirror') return null;
  const base = defaultPatternDraft(name, f.target ?? '');
  const originAxis = spec.axis.kind === 'originAxis' ? spec.axis.axis : base.originAxis;
  const angle = spec.type === 'circular' ? spec.angle.expr : base.angle;
  return {
    ...base,
    method: spec.type,
    whole: f.seedFeatureIds.length === 0,
    seeds: [...f.seedFeatureIds],
    axisMode: spec.axis.kind === 'originAxis' ? 'origin' : 'pick',
    originAxis,
    count: spec.count.expr,
    spacing: spec.type === 'linear' ? spec.spacing.expr : base.spacing,
    angle,
    fullCircle: spec.type === 'circular' ? angle === FULL_TURN : false,
  };
}

export function draftFromMirror(f: PatternFeature, name: string): MirrorDraft | null {
  const spec = f.spec;
  if (spec.type !== 'mirror') return null;
  const base = defaultMirrorDraft(name, f.target ?? '');
  const planeMode: MirrorDraft['planeMode'] = spec.plane.kind === 'origin' ? 'origin' : spec.plane.kind === 'referencePlane' ? 'referencePlane' : 'face';
  const originPlane = spec.plane.kind === 'origin' ? spec.plane.plane : base.originPlane;
  const referenceId = spec.plane.kind === 'referencePlane' ? spec.plane.featureId : '';
  return { ...base, whole: f.seedFeatureIds.length === 0, seeds: [...f.seedFeatureIds], planeMode, originPlane, referenceId, join: spec.join !== false };
}

/** The axis reference of a pick: an edge's direction (straight edge) or axis (circle), or a round face's axis. */
function axisRefOf(choice: AxisChoice, ctx: BuildContext, errors: FieldErrors): AxisRef | undefined {
  if (choice.kind === 'origin') return { kind: 'originAxis', axis: choice.axis };
  if (choice.kind === 'none') {
    errors.axis = 'Choose a direction: an origin axis, a straight edge, or a round face. Pick it in the view.';
    return undefined;
  }
  const p = choice.pick;
  if (p.topo === 'edge') {
    const ref = ctx.refOf(p, 'edge');
    if (!ref) {
      errors.axis = 'The edge is no longer on the model. Pick it again.';
      return undefined;
    }
    return { kind: 'edge', edge: { ...ref, cardinality: 'one' } };
  }
  if (p.shape !== 'cylinder' && p.shape !== 'cone') {
    errors.axis = 'That face is flat, so it gives no axis. Pick a round face, or a straight edge.';
    return undefined;
  }
  const ref = ctx.refOf(p, 'face');
  if (!ref) {
    errors.axis = 'The face is no longer on the model. Pick it again.';
    return undefined;
  }
  return { kind: 'cylinder', face: ref };
}

/** The features the repeat takes: the list's, and the features that the picked faces belong to. */
export function seedIdsOf(seeds: readonly Id[], faceFeatureIds: readonly Id[]): Id[] {
  return [...new Set([...seeds, ...faceFeatureIds])];
}

/** A whole number from 2 up, as the count of a pattern. */
function countCheck(text: string, env: BuildContext['env']): { ok: true; expr: string } | { ok: false; message: string } {
  const c = checkScalar(text, DIMENSIONLESS, env);
  if (!c.ok) return c;
  if (!(Number.isInteger(c.value) && c.value >= 2)) return { ok: false, message: 'Use a whole number of copies, 2 or more, such as 3.' };
  return { ok: true, expr: c.expr };
}

export function buildPattern(d: PatternDraft, seedIds: readonly Id[], axisChoice: AxisChoice, ctx: BuildContext): BuildResult<PatternFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (!d.whole && seedIds.length === 0) errors.features = 'Choose the features to repeat: tick them in the list, or click their faces in the view. Or choose Whole part.';
  if (!d.target) errors.target = 'Choose the body the copies go on.';
  const axis = axisRefOf(axisChoice, ctx, errors);
  const count = countCheck(d.count, ctx.env);
  if (!count.ok) errors.count = count.message;
  let spec: PatternFeature['spec'] | undefined;
  if (d.method === 'linear') {
    const sp = positiveLength(d.spacing, ctx.env);
    if (!sp.ok) errors.spacing = sp.message;
    if (axis && count.ok && sp.ok) spec = { type: 'linear', axis, count: { expr: count.expr }, spacing: { expr: sp.expr } };
  } else {
    let angle: string | undefined;
    if (d.fullCircle) angle = FULL_TURN;
    else {
      const a = checkScalar(d.angle, ANGLE_DIM, ctx.env);
      if (!a.ok) errors.angle = a.message;
      else if (!(a.value > 0 && a.value <= 2 * Math.PI + 1e-9)) errors.angle = 'Use an angle from above 0 up to 360 deg.';
      else angle = a.expr;
    }
    if (axis && count.ok && angle !== undefined) spec = { type: 'circular', axis, count: { expr: count.expr }, angle: { expr: angle } };
  }
  if (Object.keys(errors).length > 0 || spec === undefined || !d.target) return fail(errors);
  const feature: PatternFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'pattern',
    suppressed: false,
    seedFeatureIds: d.whole ? [] : [...seedIds],
    spec,
    target: d.target,
  };
  return { ok: true, feature };
}

/** The plane reference of a mirror's plane choice. A picked face must be flat, and is turned into a reference now. */
function planeRefOf(choice: PlaneChoice, ctx: BuildContext, errors: FieldErrors): PlaneRef | undefined {
  if (choice.kind === 'origin') return { kind: 'origin', plane: choice.plane };
  if (choice.kind === 'referencePlane') return { kind: 'referencePlane', featureId: choice.featureId };
  if (choice.kind === 'none') {
    errors.plane = 'Choose the mirror plane: an origin plane, a reference plane, or a flat face picked in the view.';
    return undefined;
  }
  const p = choice.pick;
  if (p.shape !== 'plane') {
    errors.plane = 'That face is not flat, so it cannot be a mirror plane. Pick a flat face.';
    return undefined;
  }
  const ref = ctx.refOf(p, 'face');
  if (!ref) {
    errors.plane = 'The face is no longer on the model. Pick it again.';
    return undefined;
  }
  return { kind: 'face', target: p.bodyId, face: ref as TopoRef };
}

export function buildMirror(d: MirrorDraft, seedIds: readonly Id[], planeChoice: PlaneChoice, ctx: BuildContext): BuildResult<PatternFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (!d.whole && seedIds.length === 0) errors.features = 'Choose the features to mirror: tick them in the list, or click their faces in the view. Or choose Whole part.';
  if (!d.target) errors.target = 'Choose the body to mirror.';
  const plane = planeRefOf(planeChoice, ctx, errors);
  if (Object.keys(errors).length > 0 || plane === undefined || !d.target) return fail(errors);
  const feature: PatternFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'pattern',
    suppressed: false,
    seedFeatureIds: d.whole ? [] : [...seedIds],
    spec: { type: 'mirror', plane, join: d.join },
    target: d.target,
  };
  return { ok: true, feature };
}

/** The field a pattern's engine failure belongs to, when its code says. Unknown codes go to the status line. */
export function patternFieldOf(code: string): keyof FieldErrors | undefined {
  switch (code) {
    case 'PATTERN_COUNT':
      return 'count';
    case 'PATTERN_SPACING':
      return 'spacing';
    case 'PATTERN_ANGLE':
      return 'angle';
    case 'AXIS_UNSUPPORTED':
    case 'AXIS_UNKNOWN':
    case 'AXIS_NOT_STRAIGHT':
    case 'AXIS_NOT_CYLINDRICAL':
    case 'AXIS_DEGENERATE':
    case 'AXIS_LOST':
      return 'axis';
    case 'PATTERN_SEED_MISSING':
    case 'PATTERN_NEW_BODY':
    case 'PATTERN_SEED_UNSUPPORTED':
    case 'NO_REFERENCES':
      return 'features';
    case 'NO_TARGET':
    case 'NO_TARGET_BODY':
      return 'target';
    default:
      return undefined;
  }
}

/** The field a mirror's engine failure belongs to. */
export function mirrorFieldOf(code: string): keyof FieldErrors | undefined {
  switch (code) {
    case 'MIRROR_PLANE':
    case 'NO_SUCH_PLANE':
      return 'plane';
    case 'MIRROR_HOLE_NEW_BODY':
      return 'join';
    case 'NO_TARGET':
    case 'NO_TARGET_BODY':
      return 'target';
    case 'PATTERN_SEED_MISSING':
    case 'PATTERN_SEED_UNSUPPORTED':
    case 'NO_SUCH_SEED':
      return 'features';
    default:
      return undefined;
  }
}

/** Whether a feature can be picked as a repeat or a mirror seed. As `seedsOf` in the document package. */
export function isRepeatable(f: Feature): boolean {
  return f.kind === 'extrude' || f.kind === 'hole' || f.kind === 'revolve' || f.kind === 'loft' || (f.kind === 'sweep' && f.path.kind !== 'edges');
}

/** The axis a pattern's dialog holds: the origin axis the draft names, or the pick in the axis slot. */
export function axisChoiceOf(d: PatternDraft, pick: AxisPick | undefined): AxisChoice {
  if (d.axisMode === 'origin') return { kind: 'origin', axis: d.originAxis };
  return pick ? { kind: 'pick', pick } : { kind: 'none' };
}

/** The plane a mirror's dialog holds: an origin plane, a reference plane, or the flat face in the plane slot. */
export function planeChoiceOf(d: MirrorDraft, pick: AxisPick | undefined): PlaneChoice {
  if (d.planeMode === 'origin') return { kind: 'origin', plane: d.originPlane };
  if (d.planeMode === 'referencePlane') return d.referenceId ? { kind: 'referencePlane', featureId: d.referenceId } : { kind: 'none' };
  return pick ? { kind: 'face', pick } : { kind: 'none' };
}

/** A topology pick of the input body, with the geometry class of the reference it resolves to (plane, cylinder, line...). */
export function axisPickOf(p: { readonly kind: 'edge' | 'face'; readonly bodyId: Id; readonly index: number; readonly key: string }, geom: string): AxisPick {
  return { bodyId: p.bodyId, index: p.index, key: p.key, topo: p.kind, shape: geom };
}

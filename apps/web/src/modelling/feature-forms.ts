// Turns the values of a feature dialog into a feature for the document, and reads a feature back into dialog values.
// Pure TypeScript with no React. Every check a dialog shows beside a field is made here, with the same expression
// parser the document uses, so a value that the dialog accepts is one the document will evaluate.

import {
  ANGLE,
  DIMENSIONLESS,
  ExpressionError,
  LENGTH,
  evaluateQuantity,
  type BodyOperation,
  type ChamferFeature,
  type Dimension,
  type Env,
  type Feature,
  type FilletFeature,
  type Id,
  type ModelDocument,
  type PlaneRef,
  type ProfileRef,
  type ExtrudeExtent,
  type ExtrudeDirection,
  type ExtrudeFeature,
  type RevolveFeature,
  type ShellFeature,
  type TopoRef,
  type Value,
  unitProblemText,
} from '@cad/document';
import { LENGTH_LIMITS_MM, formatMm } from './length-input';
import { defaultHoleDraft, draftFromHole, type HoleDraft } from './hole-forms';
import { defaultMirrorDraft, defaultPatternDraft, draftFromMirror, draftFromPattern, type MirrorDraft, type PatternDraft } from './pattern-forms';
import { defaultCombineDraft, draftFromBoolean, type CombineDraft } from './combine-forms';
import { defaultSweepDraft, draftFromSweep, type SweepDraft } from './sweep-forms';
import { defaultLoftDraft, draftFromLoft, type LoftDraft } from './loft-forms';
import { defaultHelixDraft, draftFromHelix, type HelixDraft } from './helix-forms';
import { defaultSplitDraft, draftFromSplit, type SplitDraft } from './split-forms';
import { defaultThreadDraft, draftFromThread, type ThreadDraft } from './thread-forms';
import { defaultStandardPartDraft, draftFromStandardPart, type StandardPartDraft } from './standard-part-forms';
import { defaultPlaceDraft, draftFromPlace, type PlaceDraft } from './place-forms';
import { defaultTextDraft, type TextDraft } from './text-forms';
import { defaultCableDraft, draftFromCable, type CableDraft } from './cable-forms';
import { defaultMoveDraft, defaultRotateDraft, defaultScaleDraft, draftFromMove, draftFromRotate, draftFromScale, type MoveDraft, type RotateDraft, type ScaleDraft } from './transform-forms';
import { defaultThickenDraft, defaultTiltDraft, draftFromThicken, draftFromTilt, type ThickenDraft, type TiltDraft } from './thicken-draft-forms';
import { defaultRibDraft, defaultSurfaceDraft, draftFromRib, draftFromSurface, type RibDraft, type SurfaceDraft } from './rib-surface-forms';

/**
 * A body and a topology pick of its input. The key is the stable topology key; the reference is made from it when the
 * dialog builds, against the input body, so the pick holds after the preview has consumed the edge.
 */
export interface Pick {
  readonly bodyId: Id;
  readonly index: number;
  readonly key: string;
}

/** Field name to the message shown beside it. Field names match the dialog's inputs. */
export type FieldErrors = Partial<
  Record<
    | 'name' | 'profiles' | 'axis' | 'face' | 'offset' | 'distance' | 'distance2' | 'angle' | 'size' | 'thickness' | 'edges' | 'faces' | 'target' | 'operation' | 'direction'
    // Holes (P4-02).
    | 'points' | 'diameter' | 'depth' | 'drillAngle' | 'headDiameter' | 'headDepth' | 'headAngle'
    // Threads (P7-03): the cylinder, the length and the clearance.
    | 'subject' | 'length' | 'clearance'
    // Patterns and mirrors (P4-02).
    | 'features' | 'count' | 'spacing' | 'plane' | 'join'
    // Combine (P5-02).
    | 'tools'
    // Move, rotate and scale (P8-03): the scale factor.
    | 'factor'
    // Sweep, loft and helix (P7-02).
    | 'path' | 'sections' | 'endPoint' | 'pitch' | 'turns' | 'height' | 'radius' | 'endRadius' | 'twist',
    string
  >
>;

export type BuildResult<F extends Feature = Feature> = { readonly ok: true; readonly feature: F } | { readonly ok: false; readonly errors: FieldErrors; readonly message: string };

export interface ExtrudeDraft {
  readonly kind: 'extrude';
  readonly name: string;
  readonly profiles: readonly ProfileRef[];
  readonly direction: ExtrudeDirection['kind'];
  readonly flip: boolean;
  /** The end condition the dialog offers. Up to a face or plane is `toFace`; a plane picked makes it a plane end. */
  readonly extent: 'blind' | 'throughAll' | 'toFace';
  /** The plane an up-to-face extrusion goes to when a plane (not a face) is chosen. */
  readonly plane?: PlaneRef;
  readonly distance: string;
  readonly distance2: string;
  /** Up to a face (P4-05): the extra distance beyond the face, '' for none. */
  readonly offset: string;
  /** The face an up-to-face extrusion goes to, as stored: kept when the dialog is opened or a new face is not picked. */
  readonly faceRef?: TopoRef;
  readonly operation: BodyOperation;
  readonly target: Id | '';
  /** What its sketch says of a worm or slanted teeth. The dialog keeps it as it is. */
  readonly twist?: ExtrudeFeature['twist'];
}

export interface RevolveDraft {
  readonly kind: 'revolve';
  readonly name: string;
  readonly profiles: readonly ProfileRef[];
  readonly axisSketch: Id | '';
  readonly axisLine: Id | '';
  readonly angle: string;
  readonly operation: BodyOperation;
  readonly target: Id | '';
}

export interface EdgeDraft {
  readonly kind: 'fillet' | 'chamfer';
  readonly name: string;
  readonly size: string;
}

export interface ShellDraft {
  readonly kind: 'shell';
  readonly name: string;
  readonly thickness: string;
}

export type FeatureDraft = ExtrudeDraft | RevolveDraft | EdgeDraft | ShellDraft | HoleDraft | PatternDraft | MirrorDraft | CombineDraft | SweepDraft | LoftDraft | HelixDraft | SplitDraft | ThreadDraft | MoveDraft | RotateDraft | ScaleDraft | ThickenDraft | TiltDraft | RibDraft | SurfaceDraft | StandardPartDraft | PlaceDraft | CableDraft | TextDraft;

/** What the build needs from outside the form: the document, the values of parameters, and a reference resolver. */
export interface BuildContext {
  readonly doc: ModelDocument;
  readonly featureId: Id;
  readonly env: Env;
  /** Returns the reference for a picked edge or face, or undefined when the body no longer has it. */
  readonly refOf: (pick: Pick, kind: 'face' | 'edge') => TopoRef | undefined;
  /** The references the edited feature has, each with what it stands for on the model now. */
  readonly stored?: readonly StoredRef[];
}

export interface StoredRef {
  readonly ref: TopoRef;
  readonly picks: readonly Pick[];
}

/**
 * The references for what is picked, or undefined when one is no longer on the model. A stored reference stays as it was written while
 * all that it stands for is still picked: "every edge of the top" must not become a list of edges because only the size was changed.
 */
export function refsOfPicks(picks: readonly Pick[], kind: 'face' | 'edge', ctx: BuildContext): TopoRef[] | undefined {
  const same = (a: Pick, b: Pick): boolean => a.bodyId === b.bodyId && a.key === b.key;
  const kept = (ctx.stored ?? []).filter((s) => s.picks.length > 0 && s.picks.every((p) => picks.some((q) => same(p, q))));
  const others = picks.filter((p) => !kept.some((s) => s.picks.some((q) => same(p, q)))).map((p) => ctx.refOf(p, kind));
  return others.includes(undefined) ? undefined : [...kept.map((s) => s.ref), ...(others as TopoRef[])];
}

/** Parameter values by name, for the expression checks. Parameters without a value (their expression is broken) are left out. */
export function envFromValues(doc: ModelDocument, values: ReadonlyMap<Id, Value>): Env {
  const env = new Map<string, Value>();
  for (const p of doc.parameters) {
    const v = values.get(p.id);
    if (v) env.set(p.name, v);
  }
  return env;
}

/** The dimension a parameter kind takes. */
export function dimensionOfKind(kind: 'length' | 'angle' | 'number' | 'boolean'): Dimension | undefined {
  if (kind === 'length') return LENGTH;
  if (kind === 'angle') return ANGLE;
  if (kind === 'number') return DIMENSIONLESS;
  return undefined;
}

/** A message for an expression error, in words a user can act on. */
export function expressionMessage(err: unknown, expected?: Dimension): string {
  if (!(err instanceof ExpressionError)) return 'This value is not a number.';
  switch (err.code) {
    case 'UNKNOWN_IDENTIFIER':
      return 'Unknown name. Use a parameter from the table, or a number with a unit such as 25 mm.';
    case 'UNKNOWN_FUNCTION':
      return 'Unknown function. Functions include sqrt, sin, cos, min and max.';
    case 'WRONG_UNIT':
    case 'UNKNOWN_UNIT':
      return unitProblemText(err.code, err.message, expected ?? LENGTH);
    case 'UNIT_MISMATCH':
      return expected === ANGLE ? 'Use an angle, such as 45 deg.' : expected === LENGTH ? 'Use a length, such as 25 mm, 1 in or 2.5 cm.' : 'The units do not match.';
    case 'DIVISION_BY_ZERO':
      return 'Division by zero.';
    case 'PARSE':
      return 'Not understood. Check the brackets and operators.';
    default:
      return err.message;
  }
}

export type ScalarCheck = { readonly ok: true; readonly expr: string; readonly value: number } | { readonly ok: false; readonly message: string };

const PLAIN_NUMBER = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s*$/i;

/**
 * Checks a typed dimension and returns the expression the document stores. A bare number takes the unit of the
 * expected dimension (mm or deg), so "25" means 25 mm in a length field. A value that is not a number of the
 * expected dimension is refused with the reason.
 */
export function checkScalar(text: string, expected: Dimension, env: Env): ScalarCheck {
  const c = checkScalarUnderLimit(text, expected, env);
  // Zero and negative lengths have their own messages; this is for a positive length too small to build.
  if (!c.ok || expected !== LENGTH || c.value <= 0 || c.value >= LENGTH_LIMITS_MM.min) return c;
  // The kernel cannot build a feature smaller than its smallest length; the message says so in the user's own terms.
  return { ok: false, message: `${text.trim()} is below the smallest length the app builds, ${LENGTH_LIMITS_MM.min.toFixed(6)} mm.` };
}

function checkScalarUnderLimit(text: string, expected: Dimension, env: Env): ScalarCheck {
  const src = text.trim();
  if (src === '') return { ok: false, message: expected === ANGLE ? 'Enter an angle, such as 45 deg.' : 'Enter a length, such as 25 mm.' };
  const unit = expected === ANGLE ? 'deg' : 'mm';
  try {
    const q = evaluateQuantity(src, env);
    if (!Number.isFinite(q.value)) return { ok: false, message: 'This value is not finite.' };
    if (q.dim.length === 0 && q.dim.angle === 0) {
      // Dimensionless: a bare number, or an expression of plain numbers. It takes the unit of the field.
      if (expected === DIMENSIONLESS) return { ok: true, expr: src, value: q.value };
      const expr = PLAIN_NUMBER.test(src) ? `${src.trim()} ${unit}` : `(${src}) * 1 ${unit}`;
      // The value is read back from the stored expression, so it is in canonical units (mm or radians).
      return { ok: true, expr, value: evaluateQuantity(expr, env, expected).value };
    }
    const dimOk = expected === LENGTH ? q.dim.length === 1 && q.dim.angle === 0 : expected === ANGLE ? q.dim.angle === 1 && q.dim.length === 0 : q.dim.length === 0 && q.dim.angle === 0;
    if (!dimOk) return { ok: false, message: expected === ANGLE ? 'Use an angle, such as 45 deg.' : 'Use a length, such as 25 mm, 1 in or 2.5 cm.' };
    return { ok: true, expr: src, value: q.value };
  } catch (err) {
    return { ok: false, message: expressionMessage(err, expected) };
  }
}

/** A length must be above zero. */
export function positiveLength(text: string, env: Env): ScalarCheck {
  const c = checkScalar(text, LENGTH, env);
  if (!c.ok) return c;
  if (!(c.value > 0)) return { ok: false, message: 'Enter a length greater than 0.' };
  return c;
}

export function nameCheck(name: string): string | undefined {
  return name.trim() === '' ? 'Give the feature a name.' : undefined;
}

export function fail(errors: FieldErrors, message?: string): { ok: false; errors: FieldErrors; message: string } {
  const first = Object.values(errors)[0] ?? 'Check the highlighted fields.';
  return { ok: false, errors, message: message ?? first };
}

export function bodyChoice(operation: BodyOperation, target: Id | '', errors: FieldErrors): Id | undefined {
  if (operation === 'newBody') return undefined;
  if (!target) errors.target = 'Choose the body to join, cut or intersect with.';
  return target || undefined;
}

/**
 * The extrusion from the dialog's draft. `facePick` is the face picked in the view for an up-to-face extent; without one,
 * the draft's stored face is used. The document checks the face itself (flat, parallel, in front, still there).
 */
export function buildExtrude(d: ExtrudeDraft, ctx: BuildContext, facePick?: Pick): BuildResult<ExtrudeFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.profiles.length === 0 || d.profiles.some((p) => p.outer.length === 0)) errors.profiles = 'Select a profile: a closed region of a sketch.';
  const target = bodyChoice(d.operation, d.target, errors);
  if (d.extent === 'throughAll' && d.direction === 'twoSided') errors.direction = 'Through all has no second distance. Choose one side or symmetric.';
  if (d.extent === 'toFace' && d.direction !== 'oneSide') errors.direction = 'Up to a face works in one direction only.';
  let distance: string | undefined;
  let distance2: string | undefined;
  let face: TopoRef | undefined;
  let offset: string | undefined;
  let plane: PlaneRef | undefined;
  if (d.extent === 'toFace') {
    // A face picked in the view is taken first; else the plane chosen; else the face the feature was made to.
    if (facePick) face = ctx.refOf(facePick, 'face');
    else if (d.plane) plane = d.plane;
    else face = d.faceRef;
    if (!face && !plane) errors.face = facePick ? 'The face is no longer on the model. Pick it again.' : 'Pick a flat face or a plane to go up to: click it in the view, or click a plane in the feature list.';
    if (d.offset.trim() !== '') {
      const o = checkScalar(d.offset, LENGTH, ctx.env);
      // A negative extra distance stops short of the face; the total length is checked when the model regenerates.
      if (!o.ok) errors.offset = o.message;
      else offset = o.expr;
    }
  }
  if (d.extent === 'blind') {
    const a = positiveLength(d.distance, ctx.env);
    if (a.ok) distance = a.expr;
    else errors.distance = a.message;
    if (d.direction === 'twoSided') {
      const b = checkScalar(d.distance2, LENGTH, ctx.env);
      if (b.ok && b.value < 0) errors.distance2 = 'The second distance cannot be negative.';
      else if (b.ok) distance2 = b.expr;
      else errors.distance2 = b.message;
    }
  }
  if (Object.keys(errors).length > 0) return fail(errors);
  const extent: ExtrudeExtent =
    d.extent === 'throughAll'
      ? { kind: 'throughAll' }
      : d.extent === 'toFace' && plane
        ? { kind: 'toPlane', plane, ...(offset !== undefined ? { offset: { expr: offset } } : {}) }
        : d.extent === 'toFace'
        ? { kind: 'toFace', face: face!, ...(offset !== undefined ? { offset: { expr: offset } } : {}) }
        : { kind: 'blind', distance: { expr: distance! }, ...(distance2 !== undefined ? { distance2: { expr: distance2 } } : {}) };
  const direction: ExtrudeDirection = d.direction === 'symmetric' ? { kind: 'symmetric' } : d.direction === 'twoSided' ? { kind: 'twoSided', flip: d.flip } : { kind: 'oneSide', flip: d.flip };
  const feature: ExtrudeFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'extrude',
    suppressed: false,
    profiles: d.profiles.map((p) => ({ sketchId: p.sketchId, outer: [...p.outer], holes: p.holes.map((h) => [...h]) })),
    direction,
    extent,
    operation: d.operation,
    ...(target !== undefined ? { target } : {}),
    ...(d.twist ? { twist: d.twist } : {}),
  };
  return { ok: true, feature };
}

export function buildRevolve(d: RevolveDraft, ctx: BuildContext): BuildResult<RevolveFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.profiles.length === 0 || d.profiles.some((p) => p.outer.length === 0)) errors.profiles = 'Select a profile: a closed region of a sketch.';
  if (!d.axisSketch || !d.axisLine) errors.axis = 'Choose a line of the profile sketch as the axis.';
  else if (d.profiles.length > 0 && d.profiles[0]!.sketchId !== d.axisSketch) errors.axis = 'The axis must be a line of the profile sketch.';
  const target = bodyChoice(d.operation, d.target, errors);
  const a = checkScalar(d.angle, ANGLE, ctx.env);
  let angle: string | undefined;
  if (!a.ok) errors.angle = a.message;
  else if (!(a.value > 0)) errors.angle = 'Enter an angle greater than 0.';
  else if (a.value > 2 * Math.PI + 1e-9) errors.angle = 'An angle cannot exceed a full turn, 360 deg.';
  else angle = a.expr;
  if (Object.keys(errors).length > 0) return fail(errors);
  const feature: RevolveFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'revolve',
    suppressed: false,
    profiles: d.profiles.map((p) => ({ sketchId: p.sketchId, outer: [...p.outer], holes: p.holes.map((h) => [...h]) })),
    axis: { kind: 'sketchLine', sketchId: d.axisSketch, lineId: d.axisLine },
    angle: { expr: angle! },
    operation: d.operation,
    ...(target !== undefined ? { target } : {}),
  };
  return { ok: true, feature };
}

/** The body the picked items share, or an error when they are on different bodies or none is picked. */
export function bodyOfPicks(picks: readonly Pick[], errors: FieldErrors, field: 'edges' | 'faces', what: string): Id | undefined {
  if (picks.length === 0) {
    errors[field] = `Pick at least one ${what} in the viewport.`;
    return undefined;
  }
  const bodies = new Set(picks.map((p) => p.bodyId));
  if (bodies.size > 1) {
    errors[field] = `The ${what}s must all be on one body.`;
    return undefined;
  }
  return picks[0]!.bodyId;
}

export function buildEdgeOp(d: EdgeDraft, picks: readonly Pick[], ctx: BuildContext): BuildResult<FilletFeature | ChamferFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  const target = bodyOfPicks(picks, errors, 'edges', 'edge');
  const size = positiveLength(d.size, ctx.env);
  if (!size.ok) errors.size = size.message;
  let refs: TopoRef[] = [];
  if (picks.length > 0 && !errors.edges) {
    const resolved = refsOfPicks(picks, 'edge', ctx);
    if (!resolved) errors.edges = 'One of the edges is no longer on the model. Pick it again.';
    else refs = resolved;
  }
  if (Object.keys(errors).length > 0 || target === undefined || !size.ok) return fail(errors);
  const common = { id: ctx.featureId, name: d.name.trim(), suppressed: false, target, edges: refs };
  if (d.kind === 'fillet') return { ok: true, feature: { ...common, kind: 'fillet', radius: { expr: size.expr } } };
  return { ok: true, feature: { ...common, kind: 'chamfer', distance: { expr: size.expr } } };
}

export function buildShell(d: ShellDraft, picks: readonly Pick[], ctx: BuildContext): BuildResult<ShellFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  const target = bodyOfPicks(picks, errors, 'faces', 'face');
  const t = positiveLength(d.thickness, ctx.env);
  if (!t.ok) errors.thickness = t.message;
  let refs: TopoRef[] = [];
  if (picks.length > 0 && !errors.faces) {
    const resolved = refsOfPicks(picks, 'face', ctx);
    if (!resolved) errors.faces = 'One of the faces is no longer on the model. Pick it again.';
    else refs = resolved;
  }
  if (Object.keys(errors).length > 0 || target === undefined || !t.ok) return fail(errors);
  return {
    ok: true,
    feature: { id: ctx.featureId, name: d.name.trim(), kind: 'shell', suppressed: false, target, openFaces: refs, thickness: { expr: t.expr }, direction: 'inward' },
  };
}

/** The draft that reproduces a feature, for editing it. Unknown or unsupported features give null. */
export function draftFromFeature(f: Feature): FeatureDraft | null {
  switch (f.kind) {
    case 'extrude':
      return {
        kind: 'extrude',
        name: f.name,
        profiles: f.profiles,
        direction: f.direction.kind,
        flip: 'flip' in f.direction ? f.direction.flip : false,
        extent: f.extent.kind === 'toPlane' ? 'toFace' : f.extent.kind,
        plane: f.extent.kind === 'toPlane' ? f.extent.plane : undefined,
        distance: f.extent.kind === 'blind' ? (f.extent.distance.expr) : '',
        distance2: f.extent.kind === 'blind' && f.extent.distance2 ? (f.extent.distance2.expr) : '',
        offset: (f.extent.kind === 'toFace' || f.extent.kind === 'toPlane') && f.extent.offset ? f.extent.offset.expr : '',
        faceRef: f.extent.kind === 'toFace' ? f.extent.face : undefined,
        ...(f.twist ? { twist: f.twist } : {}),
        operation: f.operation,
        target: f.target ?? '',
      };
    case 'revolve':
      return {
        kind: 'revolve',
        name: f.name,
        profiles: f.profiles,
        axisSketch: f.axis.sketchId,
        axisLine: f.axis.lineId,
        angle: (f.angle.expr),
        operation: f.operation,
        target: f.target ?? '',
      };
    case 'fillet':
      return { kind: 'fillet', name: f.name, size: (f.radius.expr) };
    case 'chamfer':
      return { kind: 'chamfer', name: f.name, size: (f.distance.expr) };
    case 'shell':
      return { kind: 'shell', name: f.name, thickness: (f.thickness.expr) };
    case 'hole':
      return draftFromHole(f);
    case 'pattern':
      return f.spec.type === 'mirror' ? draftFromMirror(f, f.name) : draftFromPattern(f, f.name);
    case 'boolean':
      return draftFromBoolean(f);
    case 'sweep':
      return draftFromSweep(f);
    case 'loft':
      return draftFromLoft(f);
    case 'helix':
      return draftFromHelix(f);
    case 'split':
      return draftFromSplit(f);
    case 'thread':
      return draftFromThread(f);
    case 'move':
      return draftFromMove(f);
    case 'rotate':
      return draftFromRotate(f);
    case 'scale':
      return draftFromScale(f);
    case 'thicken':
      return draftFromThicken(f);
    case 'draft':
      return draftFromTilt(f);
    case 'rib':
      return draftFromRib(f);
    case 'surface':
      return draftFromSurface(f);
    case 'standardPart':
      return draftFromStandardPart(f);
    case 'place':
      return draftFromPlace(f);
    case 'cable':
      return draftFromCable(f);
    default:
      return null;
  }
}

/** A length in mm, as a number, for showing in a field that has a live value. */
export function describeLength(mm: number): string {
  return `${formatMm(mm)} mm`;
}

/** Feature kinds a dialog can create or edit. Everything else is shown in the tree but has no dialog. */
export const DIALOG_KINDS = ['extrude', 'revolve', 'sweep', 'loft', 'helix', 'fillet', 'chamfer', 'shell', 'hole', 'pattern', 'mirror', 'boolean', 'split', 'thread', 'move', 'rotate', 'scale', 'thicken', 'draft', 'rib', 'surface', 'standardPart', 'place', 'cable', 'text'] as const;
export type DialogKind = (typeof DIALOG_KINDS)[number];

/** The default draft for a new feature of a kind. */
export function defaultDraft(kind: DialogKind, name: string, firstBody: Id | ''): FeatureDraft {
  switch (kind) {
    case 'extrude':
      return {
        kind,
        name,
        profiles: [],
        direction: 'oneSide',
        flip: false,
        extent: 'blind',
        distance: '10 mm',
        distance2: '0 mm',
        offset: '',
        operation: 'newBody',
        target: firstBody,
      };
    case 'revolve':
      return { kind, name, profiles: [], axisSketch: '', axisLine: '', angle: '360 deg', operation: 'newBody', target: firstBody };
    case 'fillet':
    case 'chamfer':
      return { kind, name, size: '1 mm' };
    case 'shell':
      return { kind, name, thickness: '1 mm' };
    case 'hole':
      return defaultHoleDraft(name, firstBody);
    case 'pattern':
      return defaultPatternDraft(name, firstBody);
    case 'mirror':
      return defaultMirrorDraft(name, firstBody);
    case 'boolean':
      return defaultCombineDraft(name, firstBody);
    case 'sweep':
      return defaultSweepDraft(name, firstBody);
    case 'loft':
      return defaultLoftDraft(name, firstBody);
    case 'helix':
      return defaultHelixDraft(name);
    case 'split':
      return defaultSplitDraft(name, firstBody);
    case 'thread':
      return defaultThreadDraft(name, firstBody);
    case 'move':
      return defaultMoveDraft(name, firstBody);
    case 'rotate':
      return defaultRotateDraft(name, firstBody);
    case 'scale':
      return defaultScaleDraft(name, firstBody);
    case 'thicken':
      return defaultThickenDraft(name);
    case 'draft':
      return defaultTiltDraft(name);
    case 'rib':
      return defaultRibDraft(name, firstBody);
    case 'surface':
      return defaultSurfaceDraft(name);
    case 'standardPart':
      return defaultStandardPartDraft(name);
    case 'place':
      return defaultPlaceDraft(name);
    case 'cable':
      return defaultCableDraft(name);
    case 'text':
      return defaultTextDraft(name);
  }
}

// The draft, the build and the field mapping of a hole (P4-02). Pure TypeScript with no React. A hole has a screw size or a
// custom diameter, a simple, counterbored or countersunk head, and a through or blind depth, at the points of one sketch.
// The numbers of a screw size come from the ISO table in the document package; the dialog fills them in, it never looks
// them up while the feature is built.

import { ANGLE, INSERT_ROOM, ISO_METRIC_HOLES, isoMetricHole, THREADED_INSERTS, type HoleDepth, type HoleFeature, type HoleHead, type Id } from '@cad/document';
import { checkScalar, fail, nameCheck, positiveLength, type BuildContext, type BuildResult, type FieldErrors } from './feature-forms';
import { countersinkOf, counterboreOf } from './screw-heads';

export const CUSTOM_SIZE = 'custom';

export const HOLE_FITS = [
  { value: 'tapped', label: 'Tapped size' },
  { value: 'close', label: 'Close' },
  { value: 'normal', label: 'Normal' },
  { value: 'loose', label: 'Loose' },
  { value: 'insert', label: 'Brass insert' },
] as const;
export type HoleFit = (typeof HOLE_FITS)[number]['value'];

export type HoleHeadKind = 'simple' | 'counterbore' | 'countersink';

/** The dialog's values for a hole. Every number is an expression, as the document stores it. */
export interface HoleDraft {
  readonly kind: 'hole';
  readonly name: string;
  /** The sketch the points belong to, and the points chosen. One hole feature takes points of one sketch. */
  readonly sketchId: Id | '';
  readonly points: readonly Id[];
  readonly target: Id | '';
  /** Reverses the side the hole goes into. Holes go into the material unless this is set. */
  readonly reverse: boolean;
  /** CUSTOM_SIZE, or a screw designation from the table such as "M5". */
  readonly size: string;
  readonly fit: HoleFit;
  readonly diameter: string;
  readonly head: HoleHeadKind;
  readonly headDiameter: string;
  readonly headDepth: string;
  readonly headAngle: string;
  /**
   * True when the user typed a head value. A screw size then no longer changes the head, and the dialog says so. False
   * while the head values are the screw size's own (from the head table), so choosing a size sets them.
   */
  readonly headByHand: boolean;
  readonly depth: 'through' | 'blind';
  readonly depthValue: string;
  readonly drillPoint: boolean;
  readonly drillAngle: string;
}

/** The diameter of a screw size and fit, as an expression in mm: the tapping drill for "tapped size". Undefined for a size not in the table. */
export function screwDiameter(designation: string, fit: HoleFit): string | undefined {
  if (fit === 'insert') {
    const s = THREADED_INSERTS[designation];
    return s && `${s.hole} mm`;
  }
  const row = isoMetricHole(designation);
  if (!row) return undefined;
  const mm = fit === 'tapped' ? row.tapDrill : row.clearance[fit];
  return `${mm} mm`;
}

/** The screw size and fit a diameter stands for, when it is a plain millimetre value from the table. Otherwise null (a custom diameter). */
export function screwOf(expr: string): { size: string; fit: HoleFit } | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*$/.exec(expr);
  if (!m) return null;
  const v = Number(m[1]);
  for (const row of ISO_METRIC_HOLES) {
    const fits: readonly (readonly [HoleFit, number])[] = [
      ['tapped', row.tapDrill],
      ['close', row.clearance.close],
      ['normal', row.clearance.normal],
      ['loose', row.clearance.loose],
    ];
    for (const [fit, mm] of fits) if (Math.abs(mm - v) < 1e-9) return { size: row.designation, fit };
  }
  // Last: the hole of an M2 insert is also a close fit for M3.
  for (const [size, s] of Object.entries(THREADED_INSERTS)) if (Math.abs(s.hole - v) < 1e-9) return { size, fit: 'insert' };
  return null;
}

/** How deep the hole for an insert is, as an expression. Undefined for a size without one. */
export function insertDepth(size: string): string | undefined {
  const s = THREADED_INSERTS[size];
  return s && `${Number((s.length + INSERT_ROOM.below).toFixed(1))} mm`;
}

/** The draft of a new hole. The body is the one the sketch is on, or the first body. */
export function defaultHoleDraft(name: string, target: Id | ''): HoleDraft {
  return {
    kind: 'hole',
    name,
    sketchId: '',
    points: [],
    target,
    reverse: false,
    size: 'M5',
    fit: 'normal',
    diameter: screwDiameter('M5', 'normal') ?? '5.5 mm',
    head: 'simple',
    headDiameter: countersinkOf('M5')?.diameter ?? '',
    headDepth: counterboreOf('M5')?.depth ?? '',
    headAngle: '90 deg',
    headByHand: false,
    depth: 'through',
    depthValue: '10 mm',
    drillPoint: false,
    drillAngle: '118 deg',
  };
}

/**
 * The head values a screw size gives for the head chosen, as the draft stores them. A counterbore takes its diameter and
 * depth from the table (empty when the size has none, and the user types them). A countersink takes its diameter from the
 * table, when the size has one. Undefined for a simple head or a custom size, where nothing is set.
 */
export function headValuesFor(size: string, head: HoleHeadKind): { headDiameter: string; headDepth?: string; headAngle?: string } | undefined {
  if (size === CUSTOM_SIZE) return undefined;
  if (head === 'counterbore') {
    const c = counterboreOf(size);
    return c ? { headDiameter: c.diameter, headDepth: c.depth } : { headDiameter: '', headDepth: '' };
  }
  if (head === 'countersink') {
    const c = countersinkOf(size);
    return c ? { headDiameter: c.diameter, headAngle: c.angle } : { headDiameter: '', headAngle: '90 deg' };
  }
  return undefined;
}

/** The draft that reproduces a hole, for editing it. A diameter that is not a table value opens as a custom size. */
export function draftFromHole(f: HoleFeature): HoleDraft {
  const base = defaultHoleDraft(f.name, f.target);
  const screw = screwOf(f.diameter.expr);
  const head = f.head;
  const depth = f.depth;
  return {
    ...base,
    sketchId: f.sketchId ?? '',
    points: [...(f.points ?? [])],
    reverse: f.flip === true,
    size: screw?.size ?? CUSTOM_SIZE,
    fit: screw?.fit ?? base.fit,
    diameter: f.diameter.expr,
    head: head ? head.kind : 'simple',
    headDiameter: head ? head.diameter.expr : base.headDiameter,
    headDepth: head?.kind === 'counterbore' ? head.depth.expr : base.headDepth,
    headAngle: head?.kind === 'countersink' ? head.angleDeg.expr : base.headAngle,
    headByHand: headIsByHand(screw?.size ?? CUSTOM_SIZE, f),
    depth: depth.kind === 'through' ? 'through' : 'blind',
    depthValue: depth.kind === 'blind' ? depth.depth.expr : base.depthValue,
    drillPoint: depth.kind === 'blind' && depth.drillPointAngle !== undefined,
    drillAngle: depth.kind === 'blind' && depth.drillPointAngle ? depth.drillPointAngle.expr : base.drillAngle,
  };
}

/** True when a stored head is not the one the screw size gives: it was set by hand. */
function headIsByHand(size: string, f: HoleFeature): boolean {
  const head = f.head;
  if (!head) return false;
  if (head.kind === 'counterbore') {
    // A custom size or a size with no counterbore in the table has nothing to differ from: what is typed is the user's own.
    if (size === CUSTOM_SIZE || !counterboreOf(size)) return false;
    const c = counterboreOf(size)!;
    return head.diameter.expr !== c.diameter || head.depth.expr !== c.depth;
  }
  const table = headValuesFor(size, head.kind);
  if (!table) return true;
  return head.diameter.expr !== table.headDiameter || head.angleDeg.expr !== table.headAngle;
}

/** Builds the hole feature from the draft. Every field's problem is reported beside it, in words. */
export function buildHole(d: HoleDraft, ctx: BuildContext): BuildResult<HoleFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (!d.sketchId || d.points.length === 0) errors.points = 'Choose at least one point. Click points in the view, or click a sketch in the list.';
  if (!d.target) errors.target = 'Choose the body to drill.';
  const dia = positiveLength(d.diameter, ctx.env);
  if (!dia.ok) errors.diameter = dia.message;
  let depth: HoleDepth = { kind: 'through' };
  if (d.depth === 'blind') {
    const dep = positiveLength(d.depthValue, ctx.env);
    if (!dep.ok) errors.depth = dep.message;
    let drillPointAngle: string | undefined;
    if (d.drillPoint) {
      const a = checkScalar(d.drillAngle, ANGLE, ctx.env);
      if (!a.ok) errors.drillAngle = a.message;
      else if (!(a.value > 0 && a.value < Math.PI)) errors.drillAngle = 'Use a drill point angle between 0 and 180 deg, such as 118 deg.';
      else drillPointAngle = a.expr;
    }
    if (dep.ok) depth = { kind: 'blind', depth: { expr: dep.expr }, ...(drillPointAngle !== undefined ? { drillPointAngle: { expr: drillPointAngle } } : {}) };
  }
  let head: HoleHead | undefined;
  if (d.head === 'counterbore') {
    const hd = positiveLength(d.headDiameter, ctx.env);
    const hdep = positiveLength(d.headDepth, ctx.env);
    if (!hd.ok) errors.headDiameter = hd.message;
    if (!hdep.ok) errors.headDepth = hdep.message;
    if (hd.ok && hdep.ok) head = { kind: 'counterbore', diameter: { expr: hd.expr }, depth: { expr: hdep.expr } };
  } else if (d.head === 'countersink') {
    const hd = positiveLength(d.headDiameter, ctx.env);
    const ang = checkScalar(d.headAngle, ANGLE, ctx.env);
    if (!hd.ok) errors.headDiameter = hd.message;
    if (!ang.ok) errors.headAngle = ang.message;
    else if (!(ang.value > 0 && ang.value < Math.PI)) errors.headAngle = 'Use a countersink angle between 0 and 180 deg, such as 90 deg.';
    if (hd.ok && ang.ok && ang.value > 0 && ang.value < Math.PI) head = { kind: 'countersink', diameter: { expr: hd.expr }, angleDeg: { expr: ang.expr } };
  }
  if (Object.keys(errors).length > 0 || !dia.ok) return fail(errors);
  const feature: HoleFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'hole',
    suppressed: false,
    target: d.target,
    sketchId: d.sketchId,
    points: [...d.points],
    ...(d.reverse ? { flip: true } : {}),
    diameter: { expr: dia.expr },
    depth,
    ...(head !== undefined ? { head } : {}),
  };
  return { ok: true, feature };
}

/**
 * The field a hole's engine failure belongs to, when the code or the sentence says which. Unknown codes return undefined
 * and the message is shown in the dialog's status line instead.
 */
export function holeFieldOf(code: string, head: HoleHeadKind, message: string): keyof FieldErrors | undefined {
  switch (code) {
    case 'HOLE_PLACEMENT':
    case 'NO_PLACEMENT':
    case 'NO_POINTS':
    case 'NOT_A_POINT':
    case 'NOT_A_SKETCH':
      return 'points';
    case 'NO_TARGET':
    case 'NO_TARGET_BODY':
    case 'NO_SUCH_BODY':
      return 'target';
    case 'HOLE_ANGLE':
      return head === 'countersink' ? 'headAngle' : 'drillAngle';
    case 'HOLE_HEAD_SIZE':
      return 'headDiameter';
    case 'HOLE_DEPTH':
      return head === 'counterbore' ? 'headDepth' : head === 'countersink' ? 'headDiameter' : 'depth';
    case 'NON_POSITIVE':
      if (/counterbore depth/.test(message)) return 'headDepth';
      if (/counterbore diameter|countersink diameter/.test(message)) return 'headDiameter';
      if (/depth/.test(message)) return 'depth';
      if (/diameter/.test(message)) return 'diameter';
      return undefined;
    default:
      return undefined;
  }
}

// The Thread dialog's draft (P7-03): a cylindrical face (external, a rod) or a hole (internal, a bore), an ISO metric size
// from the table, a length or the whole hole, a hand, a clearance, and a representation (drawn: the solid stays, the thread is
// a helix line; real: the groove is cut). The dialog stores this; the builder turns it into the document's thread feature.
// The thread type is not chosen: a face makes it external, a hole makes it internal.

import {
  LENGTH,
  type Feature,
  type ModelDocument,
  FIT_TOLERANCE_MM,
  ISO_METRIC_THREADS,
  fittingDiameter,
  isoMetricThread,
  sizesFitting,
  type Id,
  type IsoMetricThread,
  type ThreadFeature,
  type TopoRef,
} from '@cad/document';
import { checkScalar, nameCheck, positiveLength, type BuildContext, type BuildResult, type FieldErrors, type Pick, type envFromValues, fail } from './feature-forms';

type Env = ReturnType<typeof envFromValues>;

export type ThreadRepresentation = 'drawn' | 'real';
export type ThreadSubject = { readonly kind: 'face'; readonly face: TopoRef } | { readonly kind: 'hole'; readonly featureId: Id; readonly point: Id };

export interface ThreadDraft {
  readonly kind: 'thread';
  readonly name: string;
  /** The body the thread is on. Empty until one is chosen. */
  readonly target: Id | '';
  /** The cylinder: a face picked in the view, or a hole chosen in the list. Null until one is chosen. */
  readonly subject: ThreadSubject | null;
  /** The size's designation from the table: "M6" (coarse) or "M8x1" (fine). */
  readonly size: string;
  /** A length expression, for example "12 mm". Ignored when `full` is set (a hole only). */
  readonly length: string;
  /** The whole hole, to its depth. Only a hole can be threaded full. */
  readonly full: boolean;
  readonly hand: 'right' | 'left';
  /** Diametral clearance, an expression. Proposed when the representation is real (see proposedClearance). */
  readonly clearance: string;
  readonly representation: ThreadRepresentation;
}

/** The clearance proposed for a representation and a size: drawn none; real 0.2 mm, or 0.15 mm up to M4 (3D printing). */
export function proposedClearance(representation: ThreadRepresentation, nominal: number): string {
  if (representation === 'drawn') return '0 mm';
  return nominal <= 4 ? '0.15 mm' : '0.2 mm';
}

/**
 * The words the dialog says about the clearance: what it does to each part, in diameter terms. A clearance of c makes the
 * bolt thinner by c in diameter (its crest and root are turned down by c/2 on each side) and the nut wider by c (its bore
 * and its groove are opened by c/2 on each side), so a printed pair has c/2 of play on each flank.
 */
export function clearanceNote(representation: ThreadRepresentation, clearance: string): string {
  if (representation === 'drawn') return 'A drawn thread leaves the solid as it is, so the clearance is not used.';
  const c = Number.parseFloat(clearance);
  if (!Number.isFinite(c) || c <= 0) return 'No clearance: a printed bolt and nut would touch on their flanks and bind.';
  const mm = (Math.round(c * 1000) / 1000).toString();
  return `Clearance ${mm} mm for 3D printing: this makes the bolt thinner by ${mm} mm in diameter and the nut wider by ${mm} mm, so the two clear each other when printed. Change it to suit your printer.`;
}

export function defaultThreadDraft(name: string, firstBody: Id | ''): ThreadDraft {
  return {
    kind: 'thread',
    name,
    target: firstBody,
    subject: null,
    size: 'M6',
    length: '12 mm',
    full: false,
    hand: 'right',
    clearance: '0 mm',
    representation: 'drawn',
  };
}

/** The table row a draft's size names, or undefined. */
export function sizeOf(d: ThreadDraft): IsoMetricThread | undefined {
  return isoMetricThread(d.size);
}

/** The size that fits a cylinder of this diameter for this type and clearance, the first one in the table, or undefined. */
export function fittingSizeFor(diameter: number, type: 'external' | 'internal', clearance: number): IsoMetricThread | undefined {
  return sizesFitting(diameter, type, clearance)[0];
}

/** The words for a size that does not fit, with the one-click size, or null when the size fits. */
export function fitProblem(size: IsoMetricThread, diameter: number, type: 'external' | 'internal', clearance: number): { message: string; take?: IsoMetricThread } | null {
  const want = fittingDiameter(size, type, clearance);
  if (Math.abs(diameter - want) <= FIT_TOLERANCE_MM) return null;
  const word = type === 'external' ? 'rod' : 'hole';
  const fit = fittingSizeFor(diameter, type, clearance);
  const need = `${size.designation} needs ${round(want)} mm${type === 'internal' ? ` (the minor diameter plus ${round(clearance)} mm clearance)` : ''}`;
  if (fit) {
    return { message: `The ${word} is ${round(diameter)} mm across, but ${need}. ${fit.designation} fits this ${word}.`, take: fit };
  }
  return { message: `The ${word} is ${round(diameter)} mm across, but ${need}. No size in the table fits it.` };
}

function round(mm: number): string {
  return (Math.round(mm * 1000) / 1000).toString();
}

/** One line of what the thread will do, for the result section. */
export function threadSummary(d: ThreadDraft, bodyName: string): string {
  const size = sizeOf(d);
  const what = d.representation === 'drawn' ? 'Draw' : 'Cut';
  const kind = d.subject?.kind === 'hole' ? 'an internal' : 'an external';
  const len = d.full ? 'the whole hole' : d.length.trim();
  return `${what} ${size?.designation ?? d.size} ${kind} thread${d.representation === 'real' ? '' : ' line'} on ${bodyName}, ${len}, ${d.hand}-handed.`;
}

/**
 * Builds the thread feature. A face picked in the view is the subject; otherwise the draft's subject is used. The hole's
 * diameter (mm) is needed when the subject is a hole. Missing or wrong choices are named in the fields they belong to.
 */
export function buildThread(d: ThreadDraft, ctx: BuildContext, facePick?: Pick, holeDiameter?: number): BuildResult<ThreadFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;

  let subject: ThreadSubject | null = d.subject;
  if (facePick) {
    const face = ctx.refOf(facePick, 'face');
    if (!face) errors.subject = 'The face is no longer on the model. Pick it again.';
    else subject = { kind: 'face', face };
  }
  if (!subject) errors.subject = 'Pick a cylinder: click a round face in the view, or choose a hole in the list.';
  if (subject?.kind === 'face' && subject.face.fingerprint.geom !== 'cylinder') {
    errors.subject = 'That face is not round. Pick a round face of the rod, or a hole.';
  }

  // The body is the one the cylinder is on: a rod's face, or the body a hole drills. There is no separate choice to get wrong.
  const target: Id | '' = facePick ? facePick.bodyId : subject ? targetOf({ ...d, subject }, ctx.doc) : '';
  if (subject?.kind === 'hole' && target === '') errors.subject = 'The hole is no longer in the model. Pick it again.';

  const size = isoMetricThread(d.size);
  if (!size) errors.size = `${d.size.trim() || 'No size'} is not in the size list. Pick an ISO metric size.`;

  const type: 'external' | 'internal' = subject?.kind === 'hole' ? 'internal' : 'external';
  const clear = checkScalar(d.clearance, LENGTH, ctx.env);
  if (!clear.ok) errors.clearance = clear.message;
  else if (clear.value < 0) errors.clearance = 'The clearance cannot be negative.';

  let length: string | undefined;
  if (d.full) {
    if (type !== 'internal') errors.length = 'Full length is for a hole. Give the rod a length.';
    else length = 'full';
  } else {
    const l = positiveLength(d.length, ctx.env);
    if (l.ok) length = l.expr;
    else errors.length = l.message;
  }

  // The diameter the cylinder has, and whether the size fits it.
  if (!errors.subject && size && clear.ok && !errors.clearance && subject) {
    const diameter = subject.kind === 'face' ? 2 * (subject.face.fingerprint.radius ?? 0) : holeDiameter;
    if (diameter === undefined) errors.subject = 'The hole has no diameter yet. Check its size.';
    else {
      const problem = fitProblem(size, diameter, type, clear.value);
      if (problem) errors.size = problem.message;
    }
  }

  if (Object.keys(errors).length > 0 || target === '' || !subject || !size || length === undefined || !clear.ok) {
    return fail(errors, Object.values(errors)[0]);
  }
  const feature: ThreadFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'thread',
    suppressed: false,
    target,
    threadType: type,
    subject: subject.kind === 'face' ? { kind: 'face', face: subject.face } : { kind: 'hole', featureId: subject.featureId, point: subject.point },
    standard: 'ISO-metric',
    size: size.designation,
    pitch: { expr: `${size.pitch} mm` },
    length: length === 'full' ? { kind: 'full' } : { kind: 'length', value: { expr: length } },
    hand: d.hand,
    clearance: { expr: clear.expr },
    representation: d.representation,
  };
  return { ok: true, feature };
}

/** The body a thread is on: the one its face was picked on (not the step that made the face, which may be joined to another part), or the body its hole drills. '' when the cylinder is not chosen. */
export function targetOf(d: ThreadDraft, doc: ModelDocument): Id | '' {
  const s = d.subject;
  if (!s) return '';
  if (s.kind === 'face') return d.target || s.face.featureId;
  const hole = doc.features.find((x) => x.id === s.featureId);
  return hole?.kind === 'hole' ? hole.target : '';
}

/** The draft that reproduces a stored thread, for editing it. The hole is named by its feature and point. */
export function draftFromThread(f: ThreadFeature): ThreadDraft {
  const size = isoMetricThread(f.size);
  const length = f.length.kind === 'length' ? f.length.value.expr : '';
  return {
    kind: 'thread',
    name: f.name,
    target: f.target,
    subject: f.subject.kind === 'face' ? { kind: 'face', face: f.subject.face } : { kind: 'hole', featureId: f.subject.featureId, point: f.subject.point },
    size: size?.designation ?? f.size,
    length,
    full: f.length.kind === 'full',
    hand: f.hand,
    clearance: f.clearance.expr,
    representation: f.representation,
  };
}

/** Every size the thread tool offers, in the table's order. */
export const THREAD_SIZE_CHOICES = ISO_METRIC_THREADS;

/**
 * The feature a live preview shows: a real thread is previewed as drawn (its helix line), so no cut runs at each key press.
 * OK commits the feature as chosen, so a real thread is cut then, once.
 */
export function previewOf(f: Feature): Feature {
  return f.kind === 'thread' && f.representation === 'real' ? { ...f, representation: 'drawn' } : f;
}

/** The diameter (mm) of the cylinder a subject is: a face's, from its fingerprint; a hole's, from its expression. */
export function diameterOfSubject(subject: ThreadSubject | null, doc: ModelDocument, env: Env): number | undefined {
  if (!subject) return undefined;
  if (subject.kind === 'face') return subject.face.fingerprint.radius === undefined ? undefined : 2 * subject.face.fingerprint.radius;
  const hole = doc.features.find((f) => f.id === subject.featureId && f.kind === 'hole');
  if (!hole || hole.kind !== 'hole') return undefined;
  const c = checkScalar(hole.diameter.expr, LENGTH, env);
  return c.ok ? c.value : undefined;
}

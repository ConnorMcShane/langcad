// The helix dialog's draft, and its build into a helix feature (P7-02). A helix is a curve: it makes no body, and a sweep takes
// it as the path. It starts at a radius about one of the origin axes (X, Y or Z), winds by a pitch for a number of turns or a
// height, in a right or left hand, and narrows or widens to an end radius when one is given. A helix that starts on a circular
// edge is stored by the document; this form cannot choose an edge yet, so such a helix keeps its edge when it is edited.

import { DIMENSIONLESS, type HelixFeature, type TopoRef } from '@cad/document';
import { checkScalar, fail, nameCheck, positiveLength, type BuildContext, type BuildResult, type FieldErrors } from './feature-forms';

export type HelixSizeKind = 'turns' | 'height';

export interface HelixDraft {
  readonly kind: 'helix';
  readonly name: string;
  readonly axis: 'X' | 'Y' | 'Z';
  readonly radius: string;
  readonly pitch: string;
  readonly sizeKind: HelixSizeKind;
  /** The number of turns, or the height, as the form's text. */
  readonly size: string;
  readonly hand: 'right' | 'left';
  /** A conical helix narrows or widens to `endRadius`. Off: a cylinder. */
  readonly conical: boolean;
  readonly endRadius: string;
  /** The circular edge a stored helix starts on. Kept as it is when the helix is edited. */
  readonly startEdge?: TopoRef;
}

export function defaultHelixDraft(name: string): HelixDraft {
  return { kind: 'helix', name, axis: 'Z', radius: '10 mm', pitch: '4 mm', sizeKind: 'turns', size: '3', hand: 'right', conical: false, endRadius: '12 mm' };
}

/** The draft that reproduces a stored helix, for editing it. */
export function draftFromHelix(f: HelixFeature): HelixDraft {
  const base = {
    kind: 'helix' as const,
    name: f.name,
    pitch: f.pitch.expr,
    sizeKind: f.size.kind,
    size: f.size.kind === 'turns' ? f.size.turns.expr : f.size.height.expr,
    hand: f.hand,
    conical: f.endRadius !== undefined,
    endRadius: f.endRadius ? f.endRadius.expr : defaultHelixDraft(f.name).endRadius,
  };
  if (f.start.kind === 'circularEdge') return { ...base, axis: 'Z', radius: defaultHelixDraft(f.name).radius, startEdge: f.start.edge };
  const axis = f.start.axis.kind === 'originAxis' ? f.start.axis.axis : 'Z';
  return { ...base, axis, radius: f.start.radius.expr };
}

/** The helix from the dialog's draft: a radius about an origin axis, or the stored circular edge. */
export function buildHelix(d: HelixDraft, ctx: BuildContext): BuildResult<HelixFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;

  let start: HelixFeature['start'] | undefined;
  if (d.startEdge) {
    start = { kind: 'circularEdge', edge: d.startEdge.query ? { ...d.startEdge, cardinality: 'one' } : d.startEdge };
  } else {
    const r = positiveLength(d.radius, ctx.env);
    if (!r.ok) errors.radius = r.message;
    else start = { kind: 'radius', radius: { expr: r.expr }, axis: { kind: 'originAxis', axis: d.axis } };
  }

  const p = positiveLength(d.pitch, ctx.env);
  if (!p.ok) errors.pitch = p.message;

  let size: HelixFeature['size'] | undefined;
  if (d.sizeKind === 'turns') {
    const t = checkScalar(d.size, DIMENSIONLESS, ctx.env);
    if (!t.ok) errors.turns = t.message;
    else if (!(t.value > 0)) errors.turns = 'Enter a number of turns greater than 0.';
    else size = { kind: 'turns', turns: { expr: t.expr } };
  } else {
    const h = positiveLength(d.size, ctx.env);
    if (!h.ok) errors.height = h.message;
    else size = { kind: 'height', height: { expr: h.expr } };
  }

  let endRadius: string | undefined;
  if (d.conical) {
    const e = positiveLength(d.endRadius, ctx.env);
    if (!e.ok) errors.endRadius = e.message;
    else endRadius = e.expr;
  }

  if (Object.keys(errors).length > 0 || !start || !size || !p.ok) return fail(errors);
  const feature: HelixFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'helix',
    suppressed: false,
    start,
    pitch: { expr: p.expr },
    size,
    hand: d.hand,
    ...(endRadius !== undefined ? { endRadius: { expr: endRadius } } : {}),
  };
  return { ok: true, feature };
}

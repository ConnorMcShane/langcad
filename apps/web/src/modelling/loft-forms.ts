// The loft dialog's draft, and its build into a loft feature (P7-02). A loft runs through two or more closed profile regions, in
// order, and may end at a point of a sketch beyond its last section. Ruled joins neighbouring sections by straight faces;
// smooth (the default) fits a curved surface through them. The document checks the sections (one body per loft, no holes
// through a section) and refuses the rest in words.

import type { BodyOperation, Id, LoftEndPoint, LoftFeature, ProfileRef } from '@cad/document';
import { bodyChoice, fail, nameCheck, type BuildContext, type BuildResult, type FieldErrors } from './feature-forms';

export interface LoftDraft {
  readonly kind: 'loft';
  readonly name: string;
  /** The sections, in order. The loft runs from the first to the last. */
  readonly profiles: readonly ProfileRef[];
  readonly ruled: boolean;
  /** The optional end point: a point of this sketch, both set or both empty. */
  readonly endSketch: Id | '';
  readonly endPoint: Id | '';
  readonly operation: BodyOperation;
  readonly target: Id | '';
}

export function defaultLoftDraft(name: string, firstBody: Id | ''): LoftDraft {
  return { kind: 'loft', name, profiles: [], ruled: false, endSketch: '', endPoint: '', operation: 'newBody', target: firstBody };
}

/** The loft that a stored feature was made from, for editing it. */
export function draftFromLoft(f: LoftFeature): LoftDraft {
  const end = f.endPoint;
  return {
    kind: 'loft',
    name: f.name,
    profiles: f.profiles,
    ruled: f.ruled,
    endSketch: end && end.kind === 'sketchPoint' ? end.sketchId : '',
    endPoint: end && end.kind === 'sketchPoint' ? end.point : '',
    operation: f.operation,
    target: f.target ?? '',
  };
}

/**
 * Moves a section one place up or down the order. Out of range, or a section that is not there, leaves the list as it is.
 * The order is the loft's order, so moving a section changes the shape.
 */
export function moveSection(profiles: readonly ProfileRef[], index: number, by: -1 | 1): readonly ProfileRef[] {
  const to = index + by;
  if (index < 0 || index >= profiles.length || to < 0 || to >= profiles.length) return profiles;
  const next = [...profiles];
  const [moved] = next.splice(index, 1);
  next.splice(to, 0, moved!);
  return next;
}

/** The loft from the dialog's draft. The end point is both sketch and point, or neither. */
export function buildLoft(d: LoftDraft, ctx: BuildContext): BuildResult<LoftFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.profiles.length < (d.endPoint === '' ? 2 : 1)) errors.profiles = 'A loft needs two or more profiles, in order, or one profile and an end point. Add a profile for each section.';
  else if (d.profiles.some((p) => p.outer.length === 0)) errors.profiles = 'Each section needs a closed region of a sketch.';
  if ((d.endSketch === '') !== (d.endPoint === '')) errors.endPoint = 'Choose a point of the sketch for the end point, or clear it.';
  const target = bodyChoice(d.operation, d.target, errors);
  if (Object.keys(errors).length > 0) return fail(errors);
  const endPoint: LoftEndPoint | undefined = d.endSketch !== '' && d.endPoint !== '' ? { kind: 'sketchPoint', sketchId: d.endSketch, point: d.endPoint } : undefined;
  const feature: LoftFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'loft',
    suppressed: false,
    profiles: d.profiles.map((p) => ({ sketchId: p.sketchId, outer: [...p.outer], holes: p.holes.map((h) => [...h]) })),
    ...(endPoint !== undefined ? { endPoint } : {}),
    ruled: d.ruled,
    operation: d.operation,
    ...(target !== undefined ? { target } : {}),
  };
  return { ok: true, feature };
}

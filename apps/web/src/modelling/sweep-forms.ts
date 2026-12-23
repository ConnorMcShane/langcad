// The sweep dialog's draft, and its build into a sweep feature (P7-02, P7-06). A sweep takes closed profile regions along a path.
// The path is the curves of one sketch, in order, a helix feature, or the edges of a body (P7-06): references, picked in the view
// as chains. The document checks the path and the profile; this build checks what the form can say.

import { ANGLE, type BodyOperation, type Id, type ProfileRef, type SweepFeature, type SweepPath, type TopoRef } from '@cad/document';
import { bodyChoice, checkScalar, fail, nameCheck, type BuildContext, type BuildResult, type FieldErrors } from './feature-forms';

export type SweepPathMode = 'curves' | 'helix' | 'edges';

export interface SweepDraft {
  readonly kind: 'sweep';
  readonly name: string;
  readonly profiles: readonly ProfileRef[];
  readonly pathMode: SweepPathMode;
  /** The sketch whose curves make the path, and the curves in path order (pathMode 'curves'). */
  readonly pathSketch: Id | '';
  readonly curves: readonly Id[];
  /** The helix feature that makes the path (pathMode 'helix'). */
  readonly helix: Id | '';
  /** Edges stored by an edge path, kept as they are (pathMode 'edges'). The form cannot choose them yet. */
  readonly edges: readonly TopoRef[];
  readonly corner: 'mitre' | 'round';
  readonly orientation: 'follow' | 'upright' | 'fixed';
  /** The twist along the path, as an angle expression. Empty means no twist. Needs the Fixed orientation. */
  readonly twist: string;
  readonly operation: BodyOperation;
  readonly target: Id | '';
}

/** A new sweep: no profile and no path yet, mitred corners, following the path, joined to the first body. */
export function defaultSweepDraft(name: string, firstBody: Id | ''): SweepDraft {
  return {
    kind: 'sweep',
    name,
    profiles: [],
    pathMode: 'curves',
    pathSketch: '',
    curves: [],
    helix: '',
    edges: [],
    corner: 'mitre',
    orientation: 'follow',
    twist: '',
    operation: 'newBody',
    target: firstBody,
  };
}

/** The draft that reproduces a stored sweep, for editing it. */
export function draftFromSweep(f: SweepFeature): SweepDraft {
  const path = f.path;
  const base = {
    kind: 'sweep' as const,
    name: f.name,
    profiles: f.profiles,
    corner: f.corner,
    orientation: f.orientation,
    twist: f.twist ? f.twist.expr : '',
    operation: f.operation,
    target: f.target ?? '',
  };
  if (path.kind === 'sketchCurves') return { ...base, pathMode: 'curves', pathSketch: path.sketchId, curves: [...path.curves], helix: '', edges: [] };
  if (path.kind === 'helix') return { ...base, pathMode: 'helix', pathSketch: '', curves: [], helix: path.featureId, edges: [] };
  return { ...base, pathMode: 'edges', pathSketch: '', curves: [], helix: '', edges: [...path.edges] };
}

/** The sweep's path as the document stores it, or the reason the form cannot say it yet. */
function pathOf(d: SweepDraft, errors: FieldErrors): SweepPath | undefined {
  if (d.pathMode === 'helix') {
    if (!d.helix) errors.path = 'Choose a helix for the path, from the feature list.';
    return d.helix ? { kind: 'helix', featureId: d.helix } : undefined;
  }
  if (d.pathMode === 'edges') {
    if (d.edges.length === 0) {
      errors.path = 'Pick the edges of the body in the view: a click takes an edge and its tangent chain.';
      return undefined;
    }
    return { kind: 'edges', edges: [...d.edges] };
  }
  if (!d.pathSketch || d.curves.length === 0) {
    errors.path = 'Choose the path: the curves of one sketch, in order, from the list. A sketch row in the feature list takes all its curves.';
    return undefined;
  }
  return { kind: 'sketchCurves', sketchId: d.pathSketch, curves: [...d.curves] };
}

/** The sweep from the dialog's draft. The body choice is the same as an extrude's (see bodyChoice in feature-forms). */
export function buildSweep(d: SweepDraft, ctx: BuildContext): BuildResult<SweepFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.profiles.length === 0 || d.profiles.some((p) => p.outer.length === 0)) errors.profiles = 'Select a profile: a closed region of a sketch.';
  const path = pathOf(d, errors);
  const target = bodyChoice(d.operation, d.target, errors);
  let twist: string | undefined;
  if (d.twist.trim() !== '') {
    if (d.orientation !== 'fixed') errors.twist = 'A twist needs the Fixed orientation. Choose Fixed, or clear the twist.';
    else {
      const t = checkScalar(d.twist, ANGLE, ctx.env);
      if (!t.ok) errors.twist = t.message;
      else twist = t.expr;
    }
  }
  if (Object.keys(errors).length > 0 || !path) return fail(errors);
  const feature: SweepFeature = {
    id: ctx.featureId,
    name: d.name.trim(),
    kind: 'sweep',
    suppressed: false,
    profiles: d.profiles.map((p) => ({ sketchId: p.sketchId, outer: [...p.outer], holes: p.holes.map((h) => [...h]) })),
    path,
    corner: d.corner,
    orientation: d.orientation,
    ...(twist !== undefined ? { twist: { expr: twist } } : {}),
    operation: d.operation,
    ...(target !== undefined ? { target } : {}),
  };
  return { ok: true, feature };
}

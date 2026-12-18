// The Rib and Surface dialogs' drafts (P8-04). Both take a chain of sketch curves: the curves of one sketch, in order, picked in
// the view or taken from a sketch row of the feature list (as the sweep path is). A rib is a wall along an open chain, joined to
// the body it touches; a surface is a sheet body made by extruding the chain (open or closed) by a depth (ADR-015). The builders
// turn a draft into the stored step; the engine refuses what it cannot build (a closed rib, a rib that does not reach its body),
// and those refusals are shown as they are, in words.

import type { Id, RibFeature, SurfaceFeature } from '@cad/document';
import { fail, nameCheck, positiveLength, type BuildContext, type BuildResult, type FieldErrors } from './feature-forms';

export type RibPlacement = 'centred' | 'oneSide' | 'otherSide';

export interface RibDraft {
  readonly kind: 'rib';
  readonly name: string;
  /** The body the rib joins. Empty until one is chosen. */
  readonly target: Id | '';
  /** The sketch whose curves make the chain, and the curves in order. */
  readonly sketch: Id | '';
  readonly curves: readonly Id[];
  readonly thickness: string;
  readonly placement: RibPlacement;
  readonly depth: string;
  readonly flip: boolean;
}

export interface SurfaceDraft {
  readonly kind: 'surface';
  readonly name: string;
  readonly sketch: Id | '';
  readonly curves: readonly Id[];
  readonly depth: string;
  readonly flip: boolean;
}

/** Words for each placement, as the dialog shows them. The engine's own description is in the schema comment. */
export const RIB_PLACEMENTS: readonly { readonly value: RibPlacement; readonly label: string; readonly help: string }[] = [
  { value: 'centred', label: 'Centred', help: 'Half the thickness on each side of the curve.' },
  { value: 'oneSide', label: 'One side', help: 'All the thickness on the left of the curve, seen from the sketch normal.' },
  { value: 'otherSide', label: 'Other side', help: 'All the thickness on the right of the curve, seen from the sketch normal.' },
];

/** A new rib: 2 mm thick, centred on the curve, 5 mm deep, joined to the first body. */
export function defaultRibDraft(name: string, firstBody: Id | ''): RibDraft {
  return { kind: 'rib', name, target: firstBody, sketch: '', curves: [], thickness: '2 mm', placement: 'centred', depth: '5 mm', flip: false };
}

/** A new surface: 10 mm deep, not flipped. */
export function defaultSurfaceDraft(name: string): SurfaceDraft {
  return { kind: 'surface', name, sketch: '', curves: [], depth: '10 mm', flip: false };
}

/** The draft that reproduces a stored rib, for editing it. */
export function draftFromRib(f: RibFeature): RibDraft {
  return {
    kind: 'rib',
    name: f.name,
    target: f.target,
    sketch: f.sketchId,
    curves: [...f.curves],
    thickness: f.thickness.expr,
    placement: f.placement,
    depth: f.depth.expr,
    flip: f.flip,
  };
}

/** The draft that reproduces a stored surface, for editing it. */
export function draftFromSurface(f: SurfaceFeature): SurfaceDraft {
  return { kind: 'surface', name: f.name, sketch: f.sketchId, curves: [...f.curves], depth: f.depth.expr, flip: f.flip };
}

/** The chain the draft names, or a refusal in words when no curve is chosen. */
function chainOf(d: { readonly sketch: Id | ''; readonly curves: readonly Id[] }, errors: FieldErrors): { sketchId: Id; curves: Id[] } | undefined {
  if (!d.sketch || d.curves.length === 0) {
    errors.path = 'Choose the curves: the lines and arcs of one sketch, in order. Pick them in the view, or use a sketch row of the feature list.';
    return undefined;
  }
  return { sketchId: d.sketch, curves: [...d.curves] };
}

/** Builds the rib step: an open chain, a thickness and a depth above zero, the side of the curve, and the body it joins. */
export function buildRib(d: RibDraft, ctx: BuildContext): BuildResult<RibFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.target === '') errors.target = 'Choose the body to join the rib to: tick it in the list.';
  const chain = chainOf(d, errors);
  const thickness = positiveLength(d.thickness, ctx.env);
  if (!thickness.ok) errors.thickness = thickness.message;
  const depth = positiveLength(d.depth, ctx.env);
  if (!depth.ok) errors.depth = depth.message;
  if (Object.keys(errors).length > 0 || d.target === '' || chain === undefined || !thickness.ok || !depth.ok) return fail(errors);
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'rib',
      suppressed: false,
      target: d.target,
      sketchId: chain.sketchId,
      curves: chain.curves,
      thickness: { expr: thickness.expr },
      placement: d.placement,
      depth: { expr: depth.expr },
      flip: d.flip,
    },
  };
}

/** Builds the surface step: a chain (open or closed), a depth above zero, and the side it is extruded to. */
export function buildSurface(d: SurfaceDraft, ctx: BuildContext): BuildResult<SurfaceFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  const chain = chainOf(d, errors);
  const depth = positiveLength(d.depth, ctx.env);
  if (!depth.ok) errors.depth = depth.message;
  if (Object.keys(errors).length > 0 || chain === undefined || !depth.ok) return fail(errors);
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'surface',
      suppressed: false,
      sketchId: chain.sketchId,
      curves: chain.curves,
      depth: { expr: depth.expr },
      flip: d.flip,
    },
  };
}

/** One line of what the rib will do, for the result section. */
export function ribSummary(d: RibDraft, targetName: string): string {
  const side = RIB_PLACEMENTS.find((p) => p.value === d.placement)?.label.toLowerCase() ?? 'centred';
  const body = targetName === '' ? 'the body' : targetName;
  return `Add a rib ${d.thickness.trim() || '0 mm'} thick (${side}), ${d.depth.trim() || '0 mm'} deep, to ${body}${d.flip ? ', flipped' : ''}.`;
}

/** One line of what the surface will do, for the result section. */
export function surfaceSummary(d: SurfaceDraft): string {
  return `Make a surface ${d.depth.trim() || '0 mm'} deep from the chain of curves${d.flip ? ', flipped' : ''}.`;
}

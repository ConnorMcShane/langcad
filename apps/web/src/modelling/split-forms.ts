// The Split dialog's draft (P7-01): a body to cut, a plane to cut it with (an origin plane, a reference plane, or a flat face),
// which sides are kept (both, or only the side the body keeps its id on) and whether the sides are flipped. The dialog stores
// this; the builder turns it into the document's split feature. Body and plane ids are the ids the document stores.

import type { Id, PlaneRef, SplitFeature } from '@cad/document';
import { nameCheck, type BuildContext, type BuildResult, type FieldErrors, type Pick, fail } from './feature-forms';

export type SplitKeep = 'both' | 'one';

export interface SplitDraft {
  readonly kind: 'split';
  readonly name: string;
  /** The body to cut. Empty until one is chosen. */
  readonly target: Id | '';
  /** The cutting plane, or null until one is chosen. */
  readonly plane: PlaneRef | null;
  readonly keep: SplitKeep;
  readonly flip: boolean;
}

export const SPLIT_KEEPS: readonly { readonly keep: SplitKeep; readonly label: string }[] = [
  { keep: 'both', label: 'Keep both sides' },
  { keep: 'one', label: 'Keep one side' },
];

/** The default draft: the first body is the one cut; no plane yet. */
export function defaultSplitDraft(name: string, firstBody: Id | ''): SplitDraft {
  return { kind: 'split', name, target: firstBody, plane: null, keep: 'both', flip: false };
}

const ORIGIN_ROWS: Readonly<Record<string, 'XY' | 'XZ' | 'YZ'>> = { 'plane-xy': 'XY', 'plane-xz': 'XZ', 'plane-yz': 'YZ' };

/** The plane a row of the feature list stands for, when it is a plane. Origin planes are named by their row ids. */
export function planeOfListRow(rowId: string, isReferencePlane: boolean): PlaneRef | null {
  const origin = ORIGIN_ROWS[rowId];
  if (origin) return { kind: 'origin', plane: origin };
  if (isReferencePlane) return { kind: 'referencePlane', featureId: rowId };
  return null;
}

/** One line of what the split will do, for the result section. */
export function splitSummary(d: SplitDraft, targetName: string, planeName: string): string {
  const what = d.keep === 'both' ? `Cut ${targetName} in two` : `Keep one side of ${targetName}`;
  return `${what} with ${planeName}${d.flip ? ', flipped' : ''}.`;
}

/**
 * Builds the split feature. A flat face picked in the view is the plane; otherwise the draft's plane is used. Missing
 * choices are named in the fields they belong to.
 */
export function buildSplit(d: SplitDraft, ctx: BuildContext, facePick?: Pick): BuildResult<SplitFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.target === '') errors.target = 'Choose the body to cut: click a body in the view, or tick it in the list.';
  let plane: PlaneRef | null = d.plane;
  if (facePick) {
    const face = ctx.refOf(facePick, 'face');
    if (!face) errors.plane = 'The face is no longer on the model. Pick it again.';
    else plane = { kind: 'face', target: facePick.bodyId, face };
  }
  if (!plane && !errors.plane) errors.plane = 'Choose the cutting plane: an origin plane or a plane from the list, or click a flat face in the view.';
  if (Object.keys(errors).length > 0 || d.target === '' || plane === null) return fail(errors, Object.values(errors)[0]);
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'split',
      suppressed: false,
      target: d.target,
      plane,
      keep: d.keep,
      flip: d.flip,
    },
  };
}

/** The draft that reproduces a stored split feature, for editing it. */
export function draftFromSplit(f: SplitFeature): SplitDraft {
  return { kind: 'split', name: f.name, target: f.target, plane: f.plane, keep: f.keep, flip: f.flip };
}

// The defaults of an extrude whose profile is a sketch on a face of a body (Onshape's behaviour): it joins that body and
// its direction points out of the solid. Reversing the direction into the body makes it a Cut, unless the user has chosen
// an operation by hand. A field the user has set (operation, target or direction) is never overwritten. A sketch on an
// origin plane keeps the dialog's own defaults.

import type { Id, ModelDocument } from '@cad/document';
import type { ExtrudeDraft } from '../../modelling/feature-forms';

/** The fields the user has set by hand. */
export interface UserChoices {
  readonly operation: boolean;
  readonly target: boolean;
  readonly flip: boolean;
}

/** The body a face sketch lies on, or null when the first profile is not a sketch on a face. */
export function faceBodyOf(doc: ModelDocument, draft: Pick<ExtrudeDraft, 'profiles'>): Id | null {
  const feature = doc.features.find((f) => f.id === draft.profiles[0]?.sketchId);
  if (!feature || feature.kind !== 'sketch' || feature.plane.kind !== 'face') return null;
  return feature.plane.target;
}

/**
 * The draft with the face defaults applied. `reversed` is true when the user changed the direction in this step, which
 * makes the operation follow it: Cut when the direction now goes into the body, Join when it goes out.
 */
export function withFaceDefaults(draft: ExtrudeDraft, doc: ModelDocument, choices: UserChoices, reversed: boolean): ExtrudeDraft {
  const body = faceBodyOf(doc, draft);
  if (body === null) return draft;
  const operation = choices.operation ? draft.operation : reversed && draft.flip ? 'cut' : 'join';
  const target = choices.target ? draft.target : body;
  const flip = choices.flip ? draft.flip : operation === 'cut';
  return { ...draft, operation, target, flip };
}

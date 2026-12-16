// Reference planes that are offset from another plane. The schema and the evaluation (regen/features.ts) already exist;
// these are the document edits the app makes, so the UI and any AI call one API.

import { EditError } from '../core/diagnostics';
import type { Feature, Id, ModelDocument, PlaneRef, ReferencePlaneFeature } from '../schema/types';
import { addFeature, editFeature } from './commands';

/** A new offset plane: `distance` is an expression (a number with a unit, a parameter name or a formula). */
export function offsetPlaneFeature(id: Id, name: string, base: PlaneRef, distance: string): ReferencePlaneFeature {
  return { id, name, kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base, distance: { expr: distance } } };
}

/** Adds an offset plane at a tree position (the end by default). Its base must come before it, as for any reference. */
export function addOffsetPlane(doc: ModelDocument, plane: ReferencePlaneFeature, index?: number): ModelDocument {
  const at = index ?? doc.features.length;
  // The base must be in the document before the plane: a plane that refers to a later or missing feature is refused here.
  const spec = plane.spec;
  const base = spec.method === 'offset' ? spec.base : null;
  if (base && (base.kind === 'referencePlane' || base.kind === 'face')) {
    const target = base.kind === 'referencePlane' ? base.featureId : base.target;
    const pos = doc.features.findIndex((f) => f.id === target);
    if (pos < 0 || pos >= at) throw new EditError('BEFORE_DEPENDENCY', `${plane.id} would come before ${target}, the feature its base is on`);
  }
  return addFeature(doc, plane, index);
}

/** Changes an offset plane's base and distance. The plane keeps its id, name and place in the tree. */
export function setOffsetPlane(doc: ModelDocument, id: Id, base: PlaneRef, distance: string): ModelDocument {
  return editFeature(doc, id, (f: Feature) => {
    if (f.kind !== 'referencePlane' || f.spec.method !== 'offset') throw new EditError('NOT_AN_OFFSET_PLANE', `${id} is not an offset plane`);
    return { ...f, spec: { method: 'offset', base, distance: { expr: distance } } };
  });
}

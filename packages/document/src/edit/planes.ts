// Reference planes that are offset from another plane. The schema and the evaluation (regen/features.ts) already exist;
// these are the document edits the app makes, so the UI and any AI call one API.

import { EditError } from '../core/diagnostics';
import type { AxisRef, Feature, Id, ModelDocument, PlaneRef, ReferencePlaneFeature, ReferencePlaneSpec } from '../schema/types';
import { addFeature, editFeature } from './commands';

/** A new offset plane: `distance` is an expression (a number with a unit, a parameter name or a formula). */
export function offsetPlaneFeature(id: Id, name: string, base: PlaneRef, distance: string): ReferencePlaneFeature {
  return { id, name, kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base, distance: { expr: distance } } };
}

/**
 * An angled plane: the base turned by `angle` about `axis` (an origin axis, a straight edge or a cylinder's axis). The
 * angle is an expression: a number with an angle unit, a parameter name or a formula.
 */
export function angledPlaneFeature(id: Id, name: string, base: PlaneRef, axis: AxisRef, angle: string): ReferencePlaneFeature {
  return { id, name, kind: 'referencePlane', suppressed: false, spec: { method: 'angle', base, axis, angle: { expr: angle } } };
}

/** The feature an offset or angled plane's base and axis are on, when they name one (for the order check). */
function referencedFeatures(spec: ReferencePlaneSpec): Id[] {
  const out: Id[] = [];
  if (spec.method === 'offset' || spec.method === 'angle') {
    const base = spec.base;
    if (base.kind === 'referencePlane') out.push(base.featureId);
    else if (base.kind === 'face') out.push(base.target);
  }
  if (spec.method === 'angle') {
    const axis = spec.axis;
    if (axis.kind === 'edge') out.push(axis.edge.featureId);
    else if (axis.kind === 'cylinder') out.push(axis.face.featureId);
  }
  return out;
}

/** Adds a reference plane at a tree position (the end by default). What it refers to must come before it. */
export function addOffsetPlane(doc: ModelDocument, plane: ReferencePlaneFeature, index?: number): ModelDocument {
  const at = index ?? doc.features.length;
  // A plane that refers to a later or missing feature is refused here.
  for (const target of referencedFeatures(plane.spec)) {
    const pos = doc.features.findIndex((f) => f.id === target);
    if (pos < 0 || pos >= at) throw new EditError('BEFORE_DEPENDENCY', `${plane.id} would come before ${target}, the feature it is measured from`);
  }
  return addFeature(doc, plane, index);
}

/** Changes a reference plane's method, base, axis and angle or distance. The plane keeps its id, name and place in the tree. */
export function setReferencePlaneSpec(doc: ModelDocument, id: Id, spec: ReferencePlaneSpec): ModelDocument {
  for (const target of referencedFeatures(spec)) {
    const pos = doc.features.findIndex((f) => f.id === target);
    const me = doc.features.findIndex((f) => f.id === id);
    if (pos < 0 || (me >= 0 && pos >= me)) throw new EditError('BEFORE_DEPENDENCY', `${id} would come before ${target}, the feature it is measured from`);
  }
  return editFeature(doc, id, (f: Feature) => {
    if (f.kind !== 'referencePlane') throw new EditError('NOT_A_PLANE', `${id} is not a reference plane`);
    return { ...f, spec };
  });
}


/** Changes an offset plane's base and distance. The plane keeps its id, name and place in the tree. */
export function setOffsetPlane(doc: ModelDocument, id: Id, base: PlaneRef, distance: string): ModelDocument {
  return editFeature(doc, id, (f: Feature) => {
    if (f.kind !== 'referencePlane' || f.spec.method !== 'offset') throw new EditError('NOT_AN_OFFSET_PLANE', `${id} is not an offset plane`);
    return { ...f, spec: { method: 'offset', base, distance: { expr: distance } } };
  });
}

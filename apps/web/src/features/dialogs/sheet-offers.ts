// Feature-list rows that fill the Rib, Surface and Draft dialogs (P8-04). Each is a pure function of the draft and the document: it
// returns the update the dialog applies, and the message it shows. A sketch row takes the sketch's curves as the chain (the rule
// the sweep path uses), a body row is the body a rib joins, and a plane row is the neutral plane of a draft.

import type { Id, ModelDocument } from '@cad/document';
import { planeOfListRow } from '../../modelling/split-forms';
import type { RibDraft, SurfaceDraft } from '../../modelling/rib-surface-forms';
import type { TiltDraft } from '../../modelling/thicken-draft-forms';
import type { ListItem, ListPickResult } from './dialog-session';
import { pathCurvesOf } from './sweep-loft-offers';

/** A sketch row: its lines, arcs and splines become the chain, in the order drawn. Refused in words when it has none. */
function chainFromSketchRow(doc: ModelDocument, item: ListItem, update: (sketch: Id, curves: Id[]) => void): ListPickResult {
  const feature = doc.features.find((x) => x.id === item.id);
  if (!feature || feature.kind !== 'sketch') return { ok: false, message: `${item.name} is not a sketch.` };
  const curves = pathCurvesOf(doc, item.id);
  if (curves.length === 0) return { ok: false, message: `${item.name} has no lines, arcs or splines to use. Draw the curves in a sketch.` };
  update(item.id, curves);
  return { ok: true, message: `The curves of ${item.name} are the chain: ${curves.length} ${curves.length === 1 ? 'curve' : 'curves'}, in the order drawn.` };
}

export function offerRibFromList(doc: ModelDocument, item: ListItem, bodyIds: readonly Id[], update: (p: Partial<RibDraft>) => void): ListPickResult {
  if (item.kind === 'plane') return { ok: false, message: `${item.name} does not fill a field in a rib. Pick a sketch for the curves, or a body to join.` };
  if (item.kind === 'feature' && bodyIds.includes(item.id)) {
    update({ target: item.id });
    return { ok: true, message: `${item.name} is the body to join.` };
  }
  return chainFromSketchRow(doc, item, (sketch, curves) => update({ sketch, curves }));
}

export function offerSurfaceFromList(doc: ModelDocument, item: ListItem, update: (p: Partial<SurfaceDraft>) => void): ListPickResult {
  if (item.kind === 'plane') return { ok: false, message: `${item.name} does not fill a field in a surface. Pick a sketch for the curves.` };
  return chainFromSketchRow(doc, item, (sketch, curves) => update({ sketch, curves }));
}

/** A plane row (an origin plane or a reference plane) is the neutral plane of a draft. Anything else is refused in words. */
export function offerTiltFromList(doc: ModelDocument, item: ListItem, update: (p: Partial<TiltDraft>) => void): ListPickResult {
  const refPlane = doc.features.some((f) => f.id === item.id && f.kind === 'referencePlane');
  if (item.kind === 'plane' || refPlane) {
    const plane = planeOfListRow(item.id, refPlane);
    if (!plane) return { ok: false, message: `${item.name} is not a plane. Pick a plane for the neutral plane.` };
    update({ neutral: plane });
    return { ok: true, message: `${item.name} is the neutral plane.` };
  }
  return { ok: false, message: 'Faces are picked in the viewport. The list cannot fill them.' };
}

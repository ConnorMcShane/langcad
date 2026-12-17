// Feature-list rows that fill the sweep and loft dialogs (P7-02). Each is a pure function of the draft and the document; the
// dialog applies the update it returns and shows the message. A sketch row fills the profile first (sweep) or adds a section
// (loft). A sweep takes a sketch's curves as its path once it has a profile, and a helix row is the path.

import { regionKey, type DetectedRegion, type ModelDocument, type ProfileRef, type Id } from '@cad/document';
import type { LoftDraft } from '../../modelling/loft-forms';
import type { SweepDraft } from '../../modelling/sweep-forms';
import type { ListItem, ListPickResult } from './dialog-session';

/** The regions of sketches, by sketch id. The modelling state provides this as a Map. */
export interface SketchRegions {
  get(id: Id): { readonly regions: readonly DetectedRegion[] } | undefined;
}

/** A profile ref for a sketch region, as the profile list builds it. */
export function profileRefOf(sketchId: Id, region: DetectedRegion): ProfileRef {
  return { sketchId, outer: [...region.outer.entities], holes: region.holes.map((h) => [...h.entities]) };
}

/** The curves of a sketch that can be swept along: its lines, arcs and splines, in the order they were drawn. Circles and points cannot. */
export function pathCurvesOf(doc: ModelDocument, sketchId: Id): Id[] {
  const f = doc.features.find((x) => x.id === sketchId);
  if (!f || f.kind !== 'sketch') return [];
  return f.entities.filter((e) => e.kind === 'line' || e.kind === 'arc' || e.kind === 'spline').map((e) => e.id);
}

/** The kind of a sketch curve, in words, for a list row: "line", "arc" or "spline". */
export function curveKindOf(doc: ModelDocument, sketchId: Id, curveId: Id): string {
  const f = doc.features.find((x) => x.id === sketchId);
  const e = f && f.kind === 'sketch' ? f.entities.find((x) => x.id === curveId) : undefined;
  return e ? e.kind : 'curve';
}

export function offerSweepFromList(draft: SweepDraft, doc: ModelDocument, sketches: SketchRegions, item: ListItem, update: (p: Partial<SweepDraft>) => void): ListPickResult {
  if (item.kind === 'plane') return { ok: false, message: `${item.name} does not fill a field in a sweep. Pick a sketch for the profile or the path.` };
  if (item.kind === 'feature') {
    const f = doc.features.find((x) => x.id === item.id);
    if (!f || f.kind !== 'helix') return { ok: false, message: `${item.name} is not a helix. A sweep path is a helix, or the curves of a sketch.` };
    if (draft.pathMode === 'helix' && draft.helix === item.id) return { ok: false, message: `${item.name} is already the path.` };
    update({ pathMode: 'helix', helix: item.id, curves: [], pathSketch: '' });
    return { ok: true, message: `${item.name} is the path.` };
  }
  const feature = doc.features.find((x) => x.id === item.id);
  if (!feature || feature.kind !== 'sketch') return { ok: false, message: `${item.name} is not a sketch.` };
  if (draft.profiles.length === 0) {
    const region = sketches.get(item.id)?.regions[0];
    if (!region) return { ok: false, message: `${item.name} has no closed region to use as a profile.` };
    update({ profiles: [profileRefOf(item.id, region)] });
    return { ok: true, message: `Profile set to ${item.name}, region 1. Now choose the path: a helix, or the curves of a sketch.` };
  }
  const curves = pathCurvesOf(doc, item.id);
  if (curves.length === 0) return { ok: false, message: `${item.name} has no lines, arcs or splines to sweep along. Draw the path in a sketch.` };
  update({ pathMode: 'curves', pathSketch: item.id, curves, helix: '', edges: [] });
  return { ok: true, message: `The path is the ${curves.length} ${curves.length === 1 ? 'curve' : 'curves'} of ${item.name}, in the order drawn.` };
}

export function offerLoftFromList(draft: LoftDraft, doc: ModelDocument, sketches: SketchRegions, item: ListItem, update: (p: Partial<LoftDraft>) => void): ListPickResult {
  if (item.kind !== 'sketch') {
    return { ok: false, message: item.kind === 'plane' ? `${item.name} does not fill a field in a loft. Pick a sketch for a section.` : `${item.name} is a feature, not a section. Pick a sketch.` };
  }
  const feature = doc.features.find((x) => x.id === item.id);
  if (!feature || feature.kind !== 'sketch') return { ok: false, message: `${item.name} is not a sketch.` };
  const region = sketches.get(item.id)?.regions[0];
  if (!region) return { ok: false, message: `${item.name} has no closed region to use as a section.` };
  if (draft.profiles.some((p) => p.sketchId === item.id && regionKey(p.outer, p.holes) === region.key)) {
    return { ok: false, message: `${item.name}, region 1, is already a section of this loft.` };
  }
  const n = draft.profiles.length + 1;
  update({ profiles: [...draft.profiles, profileRefOf(item.id, region)] });
  return { ok: true, message: `${item.name}, region 1, is section ${n}.` };
}

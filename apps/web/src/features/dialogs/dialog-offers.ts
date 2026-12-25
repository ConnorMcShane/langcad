// A click on a row of the feature list while the window is open: what each kind of step takes from it.

import { type Id, regionKey } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import type { FeatureDraft } from '../../modelling/feature-forms';
import type { HoleDraft } from '../../modelling/hole-forms';
import { isRepeatable } from '../../modelling/pattern-forms';
import { planeOfListRow } from '../../modelling/split-forms';
import { offerRibFromList, offerSurfaceFromList, offerTiltFromList } from './sheet-offers';
import type { TiltDraft } from '../../modelling/thicken-draft-forms';
import type { RibDraft, SurfaceDraft } from '../../modelling/rib-surface-forms';
import { offerLoftFromList, offerSweepFromList, profileRefOf } from './sweep-loft-offers';
import type { SweepDraft } from '../../modelling/sweep-forms';
import type { LoftDraft } from '../../modelling/loft-forms';
import { workspaceStore } from '../../state/workspace-store';
import type { ListItem, ListPickResult } from './dialog-session';
import { pointIdsOf } from './dialog-start';

/** The origin planes in the feature list, by row id. */
const ORIGIN_PLANE_ROWS: Readonly<Record<string, 'XY' | 'XZ' | 'YZ'>> = { 'plane-xy': 'XY', 'plane-xz': 'XZ', 'plane-yz': 'YZ' };

/** A click on a point: it is added or removed. A point of another sketch starts the choice again, with a note saying so. */
export function togglePoint(draft: HoleDraft, sketchId: Id, pointId: Id, update: (p: Partial<FeatureDraft>) => void, note: (n: string | null) => void): void {
  if (draft.sketchId !== '' && draft.sketchId !== sketchId) {
    update({ sketchId, points: [pointId] } as Partial<FeatureDraft>);
    note('Holes take points from one sketch, so the choice started again on the other sketch.');
    return;
  }
  note(null);
  const has = draft.points.includes(pointId);
  const points = has ? draft.points.filter((p) => p !== pointId) : [...draft.points, pointId];
  update({ sketchId, points } as Partial<FeatureDraft>);
}

/** Every point of a sketch, taken at once. */
export function takeSketch(doc: ReturnType<typeof modelling.getState>['document'], sketchId: Id, update: (p: Partial<FeatureDraft>) => void, note: (n: string | null) => void): void {
  update({ sketchId, points: pointIdsOf(doc, sketchId) } as Partial<FeatureDraft>);
  note(null);
}

/**
 * Takes a feature-list row into the dialog. A sketch fills the Profile of an extrude or revolve, with its first closed
 * region. Anything else is refused with the reason, and the draft is left as it was.
 */
export function offerFromList(
  draft: FeatureDraft,
  doc: ReturnType<typeof modelling.getState>['document'],
  sketches: ReturnType<typeof modelling.getState>['sketches'],
  item: ListItem,
  update: (patch: Partial<FeatureDraft>) => void,
): ListPickResult {
  if (draft.kind === 'pattern' || draft.kind === 'mirror') {
    if (item.kind === 'feature') {
      const f = doc.features.find((x) => x.id === item.id);
      if (!f || !isRepeatable(f)) return { ok: false, message: `${item.name} cannot be repeated. Pick a hole, an extrude, a revolve, a loft or a sweep.` };
      if (draft.seeds.includes(item.id)) return { ok: false, message: `${item.name} is already chosen.` };
      update({ seeds: [...draft.seeds, item.id] } as Partial<FeatureDraft>);
      return { ok: true, message: `${item.name} chosen.` };
    }
    if (draft.kind === 'mirror' && item.kind === 'plane') {
      const origin = ORIGIN_PLANE_ROWS[item.id];
      if (origin) {
        update({ planeMode: 'origin', originPlane: origin } as Partial<FeatureDraft>);
        return { ok: true, message: `${item.name} is the mirror plane.` };
      }
      if (doc.features.some((f) => f.id === item.id && f.kind === 'referencePlane')) {
        update({ planeMode: 'referencePlane', referenceId: item.id } as Partial<FeatureDraft>);
        return { ok: true, message: `${item.name} is the mirror plane.` };
      }
      return { ok: false, message: `${item.name} cannot be a mirror plane.` };
    }
    return { ok: false, message: 'Edges and faces are picked in the viewport. The list cannot fill them.' };
  }
  if (draft.kind === 'hole') {
    if (item.kind !== 'sketch') return { ok: false, message: `${item.name} does not fill a hole. Pick a sketch, or click points in the view.` };
    const points = pointIdsOf(doc, item.id);
    if (points.length === 0) return { ok: false, message: `${item.name} has no points to drill. Add points to it first.` };
    update({ sketchId: item.id, points } as Partial<FeatureDraft>);
    return { ok: true, message: `${item.name}: ${points.length} ${points.length === 1 ? 'point' : 'points'} taken.` };
  }
  if (draft.kind === 'sweep') return offerSweepFromList(draft, doc, sketches, item, update as (p: Partial<SweepDraft>) => void);
  if (draft.kind === 'loft') return offerLoftFromList(draft, doc, sketches, item, update as (p: Partial<LoftDraft>) => void);
  if (draft.kind === 'helix') return { ok: false, message: 'A helix takes its axis and size from its fields. Set them here.' };
  if (draft.kind === 'split') {
    // A plane row is the cutting plane (an origin plane or a reference plane); a body row is the body to cut.
    const refPlane = doc.features.some((f) => f.id === item.id && f.kind === 'referencePlane');
    if (item.kind === 'plane' || refPlane) {
      const plane = planeOfListRow(item.id, refPlane);
      if (!plane) return { ok: false, message: `${item.name} is not a plane. Pick a plane, or a flat face in the view.` };
      workspaceStore.getState().setDialogPicks([]);
      update({ plane } as Partial<FeatureDraft>);
      return { ok: true, message: `${item.name} is the cutting plane.` };
    }
    if (item.kind === 'feature' && modelling.inputBodyIds().includes(item.id)) {
      update({ target: item.id } as Partial<FeatureDraft>);
      return { ok: true, message: `${item.name} is the body to cut.` };
    }
    return { ok: false, message: `${item.name} is not a plane or a body. Pick a plane, or a body.` };
  }
  // A plane row ends an extrude up to a plane: the end condition becomes up to a face or plane, and the plane is kept.
  if (draft.kind === 'extrude' && (item.kind === 'plane' || doc.features.some((f) => f.id === item.id && f.kind === 'referencePlane'))) {
    const plane = planeOfListRow(item.id, doc.features.some((f) => f.id === item.id && f.kind === 'referencePlane'));
    if (!plane) return { ok: false, message: `${item.name} cannot end an extrude. Pick a plane, or a flat face in the view.` };
    workspaceStore.getState().setDialogPicks([]);
    update({ extent: 'toFace', plane, faceRef: undefined } as Partial<FeatureDraft>);
    return { ok: true, message: `Up to ${item.name}.` };
  }
  // Rib, Surface and Draft (P8-04): a sketch row is the chain, a body row is the body a rib joins, a plane row is a draft's neutral plane.
  if (draft.kind === 'rib') return offerRibFromList(doc, item, modelling.inputBodyIds(), update as (p: Partial<RibDraft>) => void);
  if (draft.kind === 'surface') return offerSurfaceFromList(doc, item, update as (p: Partial<SurfaceDraft>) => void);
  if (draft.kind === 'draft') return offerTiltFromList(doc, item, update as (p: Partial<TiltDraft>) => void);
  const profiled = draft.kind === 'extrude' || draft.kind === 'revolve';
  if (item.kind === 'plane' || item.kind === 'feature') {
    if (!profiled) return { ok: false, message: 'Edges and faces are picked in the viewport. The list cannot fill them.' };
    return {
      ok: false,
      message: item.kind === 'plane' ? `${item.name} does not fill a field in this feature. Pick a sketch for the profile.` : `${item.name} is a feature, not a profile. Pick a sketch.`,
    };
  }
  if (!profiled) return { ok: false, message: 'Edges and faces are picked in the viewport. The list cannot fill them.' };
  const feature = doc.features.find((f) => f.id === item.id);
  const region = sketches.get(item.id)?.regions[0];
  if (!feature || feature.kind !== 'sketch' || !region) return { ok: false, message: `${item.name} has no closed region to use as a profile.` };
  const first = draft.profiles[0];
  if (first && first.sketchId === item.id && regionKey(first.outer, first.holes) === region.key && draft.profiles.length === 1) {
    return { ok: false, message: `${item.name}, region 1, is already the profile.` };
  }
  update({ profiles: [profileRefOf(item.id, region)] } as Partial<FeatureDraft>);
  return {
    ok: true,
    message: `Profile set to ${item.name}, region 1.${draft.kind === 'revolve' ? ' Now choose an axis line.' : ''}`,
  };
}

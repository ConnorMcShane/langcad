// What the feature window opens with: a new step filled from what is selected, or the step that is edited.

import type { Feature, Id, TopoRef } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { withFaceDefaults } from './face-extrude';
import { defaultDraft, type DialogKind, draftFromFeature, type FeatureDraft } from '../../modelling/feature-forms';
import { defaultFeatureName, featureKindLabel } from '../../modelling/feature-model';
import { separatePoints } from '../../sketch-points/separate-points';
import { facesOfPlace } from '../../modelling/place-forms';
import { insertName } from '../../modelling/standard-part-forms';
import { profileRefOf } from './sweep-loft-offers';
import { type FeatureDialogState, workspaceStore } from '../../state/workspace-store';
import { defaultRegions } from '../../sketch-regions/finished-sketch';
import type { TopoPick } from '../../model/selection';

/** The dialog's own state: the draft values, the new feature's id, and whether an OK is in progress. */
export interface Session {
  readonly kind: DialogKind;
  readonly featureId: Id;
  readonly editing: boolean;
  readonly initial: FeatureDraft;
  readonly original: Feature | null;
}

function newFeatureId(kind: DialogKind): Id {
  return `${kind === 'standardPart' ? 'part' : kind}_${Math.random().toString(36).slice(2, 8)}`;
}

/** True when the extrude's profile is a sketch placed on a face of a body. */
export function makeSession(dialog: FeatureDialogState, doc: ReturnType<typeof modelling.getState>['document']): Session {
  if (dialog.mode === 'edit') {
    const original = doc.features.find((f) => f.id === dialog.featureId) ?? null;
    const draft = original ? draftFromFeature(original) : null;
    const kind: DialogKind = original ? dialogKindOf(original) : 'extrude';
    return { kind, featureId: dialog.featureId, editing: true, initial: draft ?? defaultDraft(kind, '', ''), original };
  }
  const firstBody = Object.keys(modelling.getState().bodies)[0] ?? '';
  const base = defaultDraft(dialog.kind, dialog.kind === 'standardPart' ? insertName(doc, 'screw') : defaultFeatureName(doc, dialog.kind), firstBody);
  // A new extrude or revolve starts with the sketch that is selected (a sketch just finished is), using its largest
  // region: the outer boundary, not a hole inside it.
  // The sketch to start from: the selected one, else the most recently finished sketch that has regions.
  const selectedId = workspaceStore.getState().featureSelection;
  const sketchFeatures = modelling.getState().document.features.filter((f) => f.kind === 'sketch');
  const selected = selectedId && sketchFeatures.some((f) => f.id === selectedId) ? selectedId : [...sketchFeatures].reverse().find((f) => (modelling.getState().sketches.get(f.id)?.regions.length ?? 0) > 0)?.id ?? null;
  const regions = selected ? (modelling.getState().sketches.get(selected)?.regions ?? []) : [];
  const chosen = defaultRegions(regions);
  const initial0 = selected && chosen.length > 0 && (dialog.kind === 'extrude' || dialog.kind === 'revolve' || dialog.kind === 'sweep') ? ({ ...base, profiles: chosen.map((r) => profileRefOf(selected, r)) } as FeatureDraft) : base;
  // An extrude from a sketch on a face starts as a Join on that face's body (face-extrude.ts).
  const initial = initial0.kind === 'extrude' ? withFaceDefaults(initial0, doc, { operation: false, target: false, flip: false }, false) : initial0;
  // A new hole starts with the points of the sketch that is selected, else of the most recently finished sketch with points.
  const holeSketch = dialog.kind === 'hole' ? sketchWithPoints(doc, selectedId, sketchFeatures.map((f) => f.id)) : null;
  const holeStart = holeSketch ? ({ ...initial, sketchId: holeSketch, points: pointIdsOf(doc, holeSketch) } as FeatureDraft) : initial;
  // A split tool (Pattern: Linear or Circular) starts with its method chosen.
  const seeded = dialog.kind === 'pattern' && dialog.method ? ({ ...holeStart, method: dialog.method } as FeatureDraft) : dialog.kind === 'boolean' && dialog.method ? ({ ...holeStart, op: dialog.method } as FeatureDraft) : holeStart;
  return {
    kind: dialog.kind,
    featureId: newFeatureId(dialog.kind),
    editing: false,
    initial: seeded,
    original: null,
  };
}

const WITH_DIALOG = ['extrude', 'revolve', 'sweep', 'loft', 'helix', 'surface', 'fillet', 'chamfer', 'shell', 'hole', 'thread', 'pattern', 'boolean', 'split', 'thicken', 'draft', 'rib', 'move', 'rotate', 'scale', 'standardPart', 'place', 'cable'] as const satisfies readonly (DialogKind & Feature['kind'])[];

/** The dialog a kind of feature opens, or null for kinds without one. */
export function dialogOfKind(kind: string): (typeof WITH_DIALOG)[number] | null {
  return WITH_DIALOG.find((k) => k === kind) ?? null;
}

/** The dialog that edits a stored feature: a pattern or a mirror is told apart by its spec. */
function dialogKindOf(f: Feature): DialogKind {
  if (f.kind === 'pattern' && f.spec.type === 'mirror') return 'mirror';
  return dialogOfKind(f.kind) ?? 'extrude';
}

/** The faces and edges a stored feature was made with, each with the body it is on when the feature says so, to pick them again. */
export function storedRefsOf(f: Feature | null): { readonly ref: TopoRef; readonly body?: Id }[] {
  if (!f) return [];
  const on = (refs: readonly TopoRef[], body?: Id) => refs.map((ref) => ({ ref, ...(body !== undefined ? { body } : {}) }));
  switch (f.kind) {
    case 'shell':
      return on(f.openFaces, f.target);
    case 'fillet':
    case 'chamfer':
      return on(f.edges, f.target);
    case 'thicken':
    case 'draft':
      return on(f.faces, f.target);
    case 'thread':
      return f.subject.kind === 'face' ? on([f.subject.face], f.target) : [];
    case 'sweep':
      return f.path.kind === 'edges' ? on(f.path.edges) : [];
    case 'place':
      return facesOfPlace(f);
    default:
      return [];
  }
}

/** The name a dialog shows for its kind. Mirror is a pattern in the document, with a different spec. */
export function dialogKindLabel(kind: DialogKind): string {
  if (kind === 'mirror') return 'Mirror';
  if (kind === 'pattern') return 'Pattern';
  if (kind === 'text') return 'Text';
  return featureKindLabel(kind);
}

/**
 * An edited pattern or mirror keeps the picks it stored: an edge or round face for the axis, a flat face for the plane. They
 * are found again on the input body, so OK and a count change need no new pick.
 */
export function restoreStoredPicks(
  original: Feature | null,
  setSlotPicks: (slot: 'seeds' | 'axis' | 'plane' | 'extent', list: readonly TopoPick[]) => void,
  setAxisKind: (k: 'edge' | 'face') => void,
): void {
  if (!original || original.kind !== 'pattern') return;
  const spec = original.spec;
  if (spec.type === 'mirror') {
    if (spec.plane.kind === 'face') setSlotPicks('plane', modelling.inputPicksFor('face', [spec.plane.face]));
    return;
  }
  if (spec.axis.kind === 'edge') {
    setSlotPicks('axis', modelling.inputPicksFor('edge', [spec.axis.edge]));
    setAxisKind('edge');
  } else if (spec.axis.kind === 'cylinder') {
    setSlotPicks('axis', modelling.inputPicksFor('face', [spec.axis.face]));
    setAxisKind('face');
  }
}

export function previewLabel(session: Session): string {
  return session.editing ? `Edit ${session.kind}` : `New ${session.kind}`;
}

/** Points of one sketch, by id, as the document stores them (construction points are not offered). */
export function pointIdsOf(doc: ReturnType<typeof modelling.getState>['document'], sketchId: Id): Id[] {
  const f = doc.features.find((x) => x.id === sketchId);
  if (!f || f.kind !== 'sketch') return [];
  return separatePoints(f.entities).map((e) => e.id);
}

/** A pattern or a mirror that already repeats something (a seed, or the whole part): it opens on its result. */
export function repeatHasWork(d: FeatureDraft): boolean {
  return (d.kind === 'pattern' || d.kind === 'mirror') && (d.whole || d.seeds.length > 0);
}

/** The selected sketch when it has points, else the most recently finished sketch that has points; null when none has. */
function sketchWithPoints(doc: ReturnType<typeof modelling.getState>['document'], selectedId: Id | null, sketchIds: readonly Id[]): Id | null {
  const hasPoints = (id: Id) => pointIdsOf(doc, id).length > 0;
  if (selectedId && sketchIds.includes(selectedId) && hasPoints(selectedId)) return selectedId;
  return [...sketchIds].reverse().find(hasPoints) ?? null;
}

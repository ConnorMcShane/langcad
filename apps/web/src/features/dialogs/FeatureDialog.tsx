// The feature dialog, shown at the top of the left panel the way Onshape shows its feature editors. One component serves
// extrude, revolve, fillet, chamfer and shell, for a new feature or an edit. While it is open:
//   - every valid change is previewed in the viewport (the modelling layer draws it, the dialog only asks for it);
//   - picks are the dialog's own list (edges or faces, as the kind needs), made by clicking the input body; each is listed
//     with Show and Remove, and it is kept by key so a preview that consumes it does not lose it;
//   - OK commits the preview as one undo step; Cancel, Escape and a click on the dialog's close button discard it.
// Every number field takes an expression, a parameter name or a number with a unit (see feature-forms.ts).

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { regionKey, ANGLE, LENGTH, addFeature, addHole, addMirror, addPattern, editFeature, type Feature, type Id, type ModelDocument, type TopoRef } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { withFaceDefaults } from './face-extrude';
import {
  buildEdgeOp,
  buildExtrude,
  buildRevolve,
  buildShell,
  defaultDraft,
  draftFromFeature,
  envFromValues,
  type BuildContext,
  type BuildResult,
  type DialogKind,
  type ExtrudeDraft,
  type FeatureDraft,
  type FieldErrors,
  type Pick,
  type RevolveDraft,
  type EdgeDraft,
  type ShellDraft,
} from '../../modelling/feature-forms';
import { defaultFeatureName, featureStatus, featureKindLabel, plainFailure } from '../../modelling/feature-model';
import { buildHole, holeFieldOf, type HoleDraft } from '../../modelling/hole-forms';
import {
  axisChoiceOf,
  axisPickOf,
  buildMirror,
  buildPattern,
  isRepeatable,
  mirrorFieldOf,
  patternFieldOf,
  planeChoiceOf,
  seedIdsOf,
  type AxisChoice,
  type MirrorDraft,
  type PatternDraft,
  type PlaneChoice,
} from '../../modelling/pattern-forms';
import { separatePoints } from '../../sketch-points/separate-points';
import { clearViewOfDialog, keepViewOfDialog } from './dialog-view';
import { CombineFields } from './CombineFields';
import { buildCombine, type CombineDraft } from '../../modelling/combine-forms';
import { buildSplit, planeOfListRow, type SplitDraft } from '../../modelling/split-forms';
import { buildThread, diameterOfSubject, previewOf, type ThreadDraft } from '../../modelling/thread-forms';
import { ThreadFields } from './ThreadFields';
import { StandardPartFields } from './StandardPartFields';
import { anySeatOfPick, buildMotor, buildStandardPart, fillsHoles, insertName, openingsFor, placesFor, sitsOnFace, wallOfPick, type MotorWall, type Seat, type StandardPartDraft } from '../../modelling/standard-part-forms';
import { CableFields } from './CableFields';
import { PlaceFields } from './PlaceFields';
import { buildCable, roomFor, type CableDraft } from '../../modelling/cable-forms';
import { buildPlace, facesOfPlace, fitOf, pairsOf, type PlaceDraft } from '../../modelling/place-forms';
import { MoveFields, RotateFields, ScaleFields } from './TransformFields';
import { ThickenFields, TiltFields } from './ThickenFields';
import { RibFields, SurfaceFields } from './RibFields';
import { offerRibFromList, offerSurfaceFromList, offerTiltFromList } from './sheet-offers';
import { buildThicken, buildTilt, type ThickenDraft, type TiltDraft } from '../../modelling/thicken-draft-forms';
import { buildRib, buildSurface, type RibDraft, type SurfaceDraft } from '../../modelling/rib-surface-forms';
import { buildMove, buildRotate, buildScale, type MoveDraft, type RotateDraft, type ScaleDraft } from '../../modelling/transform-forms';
import { SplitFields, splitPlaneName } from './SplitFields';
import { HoleFields, type EngineIssue } from './HoleFields';
import { OperationFields } from './OperationFields';
import { ProfileList } from './ProfileList';
import { SweepFields } from './SweepFields';
import { LoftFields } from './LoftFields';
import { HelixFields } from './HelixFields';
import { offerLoftFromList, offerSweepFromList, profileRefOf } from './sweep-loft-offers';
import { buildSweep, type SweepDraft } from '../../modelling/sweep-forms';
import { buildLoft, type LoftDraft } from '../../modelling/loft-forms';
import { buildHelix, type HelixDraft } from '../../modelling/helix-forms';
import { MirrorFields, PatternFields, type RepeatProps } from './PatternFields';
import { samePick, usePickSlots } from './pick-slots';
import { tangentChainOf } from './sweep-edge-chain';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';
import { bodyCatalog } from '../../viewport/body-catalog';
import { defaultRegions } from '../../sketch-regions/finished-sketch';
import { closeFeatureDialog, pickKindOf, setDialogPickKind, setListPicker, type ListItem, type ListPickResult } from './dialog-session';
import { FieldShell, ScalarField, TextField, bodyName } from './fields';
import { axisLinesOf, axisWorldSegment, showSegment, type AxisLine } from './axis-highlight';
import type { TopoPick } from '../../model/selection';
import type { FeatureDialogState } from '../../state/workspace-store';

const PREVIEW_DELAY_MS = 180;

/** The dialog's own state: the draft values, the new feature's id, and whether an OK is in progress. */
interface Session {
  readonly kind: DialogKind;
  readonly featureId: Id;
  readonly editing: boolean;
  readonly initial: FeatureDraft;
  readonly original: Feature | null;
}

function newFeatureId(kind: DialogKind): Id {
  return `${kind === 'standardPart' ? 'part' : kind}_${Math.random().toString(36).slice(2, 8)}`;
}

export function FeatureDialog() {
  const dialog = useWorkspace((s) => s.featureDialog);
  const doc = useStore(modelling.store, (s) => s.document);
  const sketches = useStore(modelling.store, (s) => s.sketches);
  const paramValues = useStore(modelling.store, (s) => s.paramValues);
  const preview = useStore(modelling.store, (s) => s.preview);
  const bodies = useStore(modelling.store, (s) => s.bodies);

  // A session is made once per opening of the dialog (the dialog object changes when it opens).
  const current = useMemo(() => (dialog ? makeSession(dialog, modelling.getState().document) : null), [dialog]);
  // Whether the feature was already failing when this dialog opened. An edit that makes a working feature fail is refused;
  // a feature that was already failing (after a change further up) can still be renamed, changed or partly repaired.
  const failedAtOpen = useMemo(() => (dialog && current ? modelling.getState().features[current.featureId]?.state === 'error' : false), [dialog]);
  const feature = current?.editing && current.original ? (doc.features.find((f) => f.id === current.original!.id) ?? null) : null;

  if (!dialog || !current) return null;
  if (current.editing && !feature) {
    return (
      <section className="feature-dialog" aria-labelledby="dialog-title" data-testid="feature-dialog">
        <h2 id="dialog-title" className="dialog-title">Edit feature</h2>
        <p className="dialog-error" role="alert">This feature no longer exists. Close this and select another one.</p>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={() => closeFeatureDialog()} data-testid="dialog-cancel">Close</button>
        </div>
      </section>
    );
  }

  return (
    <DialogBody
      key={current.featureId}
      session={current}
      doc={doc}
      sketches={sketches}
      paramValues={paramValues}
      preview={preview}
      bodies={bodies}
      pick={pickKindOf(current.kind)}
      failedAtOpen={failedAtOpen}
    />
  );
}

/** True when the extrude's profile is a sketch placed on a face of a body. */
function makeSession(dialog: FeatureDialogState, doc: ReturnType<typeof modelling.getState>['document']): Session {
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

/** The diameter a thread's cylinder has: a face picked in the view, or the chosen hole. */
function threadDiameter(draft: ThreadDraft, picks: readonly TopoPick[], ctx: BuildContext, doc: ModelDocument, env: BuildContext['env']): number | undefined {
  const pick = picks[picks.length - 1];
  if (pick) {
    const ref = ctx.refOf(pick, 'face');
    return ref?.fingerprint.radius === undefined ? undefined : 2 * ref.fingerprint.radius;
  }
  return diameterOfSubject(draft.subject, doc, env);
}

/** The dialog that edits a stored feature: a pattern or a mirror is told apart by its spec. */
function dialogKindOf(f: Feature): DialogKind {
  if (f.kind === 'pattern') return f.spec.type === 'mirror' ? 'mirror' : 'pattern';
  if (f.kind === 'hole' || f.kind === 'extrude' || f.kind === 'revolve' || f.kind === 'sweep' || f.kind === 'loft' || f.kind === 'helix' || f.kind === 'fillet' || f.kind === 'chamfer' || f.kind === 'shell' || f.kind === 'boolean' || f.kind === 'split' || f.kind === 'thread' || f.kind === 'move' || f.kind === 'rotate' || f.kind === 'scale' || f.kind === 'thicken' || f.kind === 'draft' || f.kind === 'rib' || f.kind === 'surface' || f.kind === 'standardPart' || f.kind === 'place' || f.kind === 'cable') return f.kind;
  return 'extrude';
}

/** The name a dialog shows for its kind. Mirror is a pattern in the document, with a different spec. */
function dialogKindLabel(kind: DialogKind): string {
  if (kind === 'mirror') return 'Mirror';
  if (kind === 'pattern') return 'Pattern';
  return featureKindLabel(kind);
}

/**
 * An edited pattern or mirror keeps the picks it stored: an edge or round face for the axis, a flat face for the plane. They
 * are found again on the input body, so OK and a count change need no new pick.
 */
function restoreStoredPicks(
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

/** The origin planes in the feature list, by row id. */
const ORIGIN_PLANE_ROWS: Readonly<Record<string, 'XY' | 'XZ' | 'YZ'>> = { 'plane-xy': 'XY', 'plane-xz': 'XZ', 'plane-yz': 'YZ' };

interface BodyProps {
  session: Session;
  doc: ReturnType<typeof modelling.getState>['document'];
  sketches: ReturnType<typeof modelling.getState>['sketches'];
  paramValues: ReturnType<typeof modelling.getState>['paramValues'];
  preview: ReturnType<typeof modelling.getState>['preview'];
  bodies: ReturnType<typeof modelling.getState>['bodies'];
  pick: 'edge' | 'face' | null;
  /** The feature was already failing when the dialog opened (see FeatureDialog). */
  failedAtOpen: boolean;
}

type InputState = { readonly status: 'loading' } | { readonly status: 'ready' } | { readonly status: 'failed'; readonly message: string };

function DialogBody({ session, doc, sketches, paramValues, preview, bodies, pick, failedAtOpen }: BodyProps) {
  const [draft, setDraft] = useState<FeatureDraft>(session.initial);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busyOk, setBusyOk] = useState(false);
  // Pick requirements ("Pick at least one edge") are said only after the user tries to finish, not while they pick.
  const [attempted, setAttempted] = useState(false);
  const [input, setInput] = useState<InputState>(pick ? { status: 'loading' } : { status: 'ready' });
  // The bodies just before this feature (its input), once loaded. A Combine lists these, so its consumed tools are listed.
  const [inputIds, setInputIds] = useState<readonly string[]>([]);
  const combineBodies = useMemo(() => Object.fromEntries(inputIds.map((id) => [id, true])), [inputIds]);
  // The bodies a Move, Rotate or Scale can change: every body but this step's own (its preview body carries its id).
  const bodiesBeforeStep = useMemo(() => Object.fromEntries(Object.entries(bodies).filter(([id]) => id !== session.featureId)), [bodies, session.featureId]);
  // A feature that picks shows its input body first, so its picks can be made on the body they refer to. The result
  // is one click away and is what OK applies.
  // A pattern or a mirror opens on its input while nothing is repeated yet, so a click on a face counts at once. Once it
  // has a seed (or repeats the whole part) it opens on its result, so the copies are seen as the fields are set. Its picks
  // are made on the input: a pick, or Pick faces, switches to it.
  const repeatKind = session.kind === 'pattern' || session.kind === 'mirror';
  const [resultView, setResultView] = useState(repeatKind && repeatHasWork(session.initial));
  const showResult = pick ? resultView : true;
  const dialogPicks = useWorkspace((s) => s.dialogPicks);
  // A sweep that takes body edges (P7-06): an edge click takes the edge with its tangent chain. Shift adds or removes the chain.
  // The chain is the path, kept as references, and its edges are the picks the view shows.
  const chainClick = useWorkspace((s) => s.edgeChainClick);
  const chainOn = draft.kind === 'sweep' && draft.pathMode === 'edges';
  useEffect(() => {
    workspaceStore.getState().setEdgeChainOn(chainOn);
  }, [chainOn]);
  useEffect(() => () => workspaceStore.getState().setEdgeChainOn(false), []);
  // While the path is taken from edges, the body is loaded and its edges are the pick kind (as a fillet's are). Leaving the mode,
  // or closing the dialog, stops the pick. A reopened edge sweep shows its stored edges as the picks.
  useEffect(() => {
    if (!chainOn) return;
    let cancelled = false;
    const original = session.editing ? session.original : null;
    void modelling.beginInput(original ? original.id : null).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setInput({ status: 'failed', message: res.message });
        return;
      }
      setInputIds(modelling.inputBodyIds());
      const stored = workspaceStore.getState().dialogPicks;
      if (stored.length === 0 && draft.kind === 'sweep' && draft.edges.length > 0) {
        workspaceStore.getState().setDialogPicks(modelling.inputPicksFor('edge', draft.edges));
      }
      setDialogPickKind('edge');
    });
    return () => {
      cancelled = true;
      setDialogPickKind(null);
    };
    // Runs when the path mode changes; the draft's edges are read when it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainOn]);
  useEffect(() => {
    if (!chainClick || draft.kind !== 'sweep') return;
    const { pick, additive } = chainClick;
    const mesh = bodyCatalog.getState().bodies[pick.bodyId];
    if (!mesh) return;
    const chain = tangentChainOf(mesh, pick.index).map((index) => ({ index, ref: modelling.inputEdgeRef(pick.bodyId, index) }));
    const chainRefs = chain.flatMap((c) => (c.ref ? [c.ref] : []));
    if (chainRefs.length === 0) return;
    const chainKeys = new Set(chainRefs.map((r) => r.key));
    const chainPicks: TopoPick[] = chain.flatMap((c) => (c.ref ? [{ kind: 'edge' as const, bodyId: pick.bodyId, index: c.index, key: c.ref.key }] : []));
    // The edges of one body only: a pick on another body starts the path again.
    const shown = workspaceStore.getState().dialogPicks;
    const sameBody = shown.every((p) => p.bodyId === pick.bodyId);
    const chainIn = chainRefs.every((r) => draft.edges.some((c) => c.key === r.key));
    let nextRefs: TopoRef[];
    let nextPicks: TopoPick[];
    if (!additive || !sameBody) {
      nextRefs = chainRefs;
      nextPicks = chainPicks;
    } else if (chainIn) {
      // Shift on a chain already in the path takes it out.
      nextRefs = draft.edges.filter((r) => !chainKeys.has(r.key));
      nextPicks = shown.filter((p) => !chainKeys.has(p.key));
    } else {
      nextRefs = [...draft.edges.filter((r) => !chainKeys.has(r.key)), ...chainRefs];
      nextPicks = [...shown.filter((p) => !chainKeys.has(p.key)), ...chainPicks];
    }
    update({ edges: nextRefs, pathMode: 'edges', pathSketch: '', curves: [], helix: '' } as Partial<FeatureDraft>);
    workspaceStore.getState().setDialogPicks(nextPicks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainClick]);

  // A helix that starts on a circular edge (P7-02b): the view picks edges while this is on, and the last edge picked is the start.
  const [helixEdgePick, setHelixEdgePick] = useState(false);
  useEffect(() => {
    if (!helixEdgePick || draft.kind !== 'helix') return;
    const edge = [...dialogPicks].reverse().find((p) => p.kind === 'edge');
    if (!edge) return;
    const ref = modelling.inputTopoRef(edge.bodyId, 'edge', edge.key);
    setHelixEdgePick(false);
    setDialogPickKind(null);
    if (ref) update({ startEdge: ref } as Partial<FeatureDraft>);
  }, [dialogPicks, helixEdgePick, draft.kind]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const titleId = 'dialog-title';
  const inputReady = input.status === 'ready';

  const env = useMemo(() => envFromValues(doc, paramValues), [doc, paramValues]);
  // A pattern or a mirror has three pick slots, seeds (faces), axis and plane (see pick-slots.ts). Other dialogs pick into the
  // store's one list, filtered by the kind they need.
  // A pattern or a mirror shows its result when a pick lands; other dialogs keep picking on the input.
  const slots = usePickSlots('seeds', { onPick: repeatKind ? () => setResultView(true) : undefined });
  const [axisKind, setAxisKind] = useState<'edge' | 'face'>('edge');
  const picks: TopoPick[] = useMemo(() => (pick && !repeatKind ? dialogPicks.filter((p) => p.kind === pick) : []), [pick, repeatKind, dialogPicks]);
  // A split shows its result once it has a plane: a face picked in the view, or a plane from the list.
  const splitReady = draft.kind === 'split' && (picks.length > 0 || draft.plane !== null);
  useEffect(() => {
    if (splitReady) setResultView(true);
  }, [splitReady]);
  const geomOf = (p: TopoPick): string => modelling.inputTopoRef(p.bodyId, p.kind, p.key)?.fingerprint.geom ?? '';
  const featureOfFace = (p: TopoPick): Id | undefined => modelling.inputTopoRef(p.bodyId, 'face', p.key)?.featureId;
  const axisPickTop = repeatKind ? slots.picks.axis[0] : undefined;
  const planePickTop = repeatKind ? slots.picks.plane[0] : undefined;
  const extentPickTop = slots.picks.extent[slots.picks.extent.length - 1];
  const faceFeatureIds: Id[] = slots.picks.seeds.map(featureOfFace).filter((x): x is Id => x !== undefined);
  // What a repeat is built from: the seeds (ticked features and the features of the picked faces), and its axis or plane.
  const listSeeds: readonly Id[] = draft.kind === 'pattern' || draft.kind === 'mirror' ? draft.seeds : [];
  const repeatIn: RepeatInputs = {
    seedIds: seedIdsOf(listSeeds, faceFeatureIds),
    axis: draft.kind === 'pattern' ? axisChoiceOf(draft, axisPickTop ? axisPickOf(axisPickTop, geomOf(axisPickTop)) : undefined) : { kind: 'none' },
    plane: draft.kind === 'mirror' ? planeChoiceOf(draft, planePickTop ? axisPickOf(planePickTop, geomOf(planePickTop)) : undefined) : { kind: 'none' },
    extent: extentPickTop,
  };

  const ctx: BuildContext = {
    doc,
    featureId: session.featureId,
    env,
    refOf: (p, kind) => modelling.inputTopoRef(p.bodyId, kind, p.key),
  };
  // Two parts are shown together as soon as a pair of faces says how.
  const fit = draft.kind === 'place' ? fitOf(draft, picks, ctx.refOf) : null;
  const pairs = fit ? pairsOf(fit) : 0;
  useEffect(() => {
    if (pairs > 0) setResultView(true);
  }, [pairs]);
  // So is a cable, once both of its ends are clicked.
  const cableRuns = draft.kind === 'cable' && picks.length > 1;
  useEffect(() => {
    if (cableRuns) setResultView(true);
  }, [cableRuns]);
  const result = buildDraft(draft, picks, ctx, repeatIn);
  const errors: FieldErrors = result.ok ? {} : result.errors;

  // Load the input body once per opening. An edited feature starts with the picks it stored.
  useEffect(() => {
    if (!pick) return;
    let cancelled = false;
    const original = session.editing ? session.original : null;
    void modelling.beginInput(original ? original.id : null).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setInput({ status: 'failed', message: res.message });
        return;
      }
      const refs = original && 'openFaces' in original ? original.openFaces : original && 'edges' in original ? original.edges : original && (original.kind === 'thicken' || original.kind === 'draft') ? original.faces : original?.kind === 'sweep' && original.path.kind === 'edges' ? original.path.edges : original?.kind === 'place' ? facesOfPlace(original) : [];
      setInputIds(modelling.inputBodyIds());
      workspaceStore.getState().setDialogPicks(modelling.inputPicksFor(pick, refs));
      restoreStoredPicks(original, slots.setSlotPicks, setAxisKind);
      // Loading the input switches the view to it. A repeat dialog keeps the view it opens on (see resultView above).
      if (repeatKind) {
        const shown = repeatHasWork(session.initial);
        workspaceStore.getState().setDialogResultShown(shown);
        modelling.setResultShown(shown);
      }
      setInput({ status: 'ready' });
    });
    return () => {
      cancelled = true;
    };
    // Opened once per dialog session; the session is replaced when the dialog opens again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A dialog that picks (hole, pattern, mirror) moves the view clear of its box when the part would be under it.
  // The view keeps its direction and distance. Once, when the dialog opens: the box is measured after it is drawn.
  useEffect(() => {
    if (session.kind !== 'hole' && session.kind !== 'pattern' && session.kind !== 'mirror' && session.kind !== 'standardPart' && session.kind !== 'place' && session.kind !== 'cable') return;
    const frame = requestAnimationFrame(() => {
      clearViewOfDialog();
    });
    return () => cancelAnimationFrame(frame);
    // Opened once per dialog session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Holes that are filled can be clicked too: the screws and nuts in them are hidden while the input is shown.
  const docBefore = useMemo(() => ({ ...doc, features: doc.features.filter((f) => f.id !== session.featureId) }), [doc, session.featureId]);
  const pickingHoles = session.kind === 'standardPart' && !showResult;
  useEffect(() => {
    if (!pickingHoles) return;
    const store = workspaceStore.getState();
    const out = fillsHoles(docBefore).filter((id) => !store.hiddenBodies.includes(id));
    for (const id of out) store.setBodyVisible(id, false);
    return () => {
      for (const id of out) workspaceStore.getState().setBodyVisible(id, true);
    };
    // The list is made once for each time the input is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickingHoles]);

  // The viewport shows the input or the result, as the user chose. Picks belong to the input view only.
  useEffect(() => {
    if (!pick) return;
    workspaceStore.getState().setDialogResultShown(showResult);
    modelling.setResultShown(showResult);
  }, [pick, showResult]);

  // An up-to-face extrusion (P4-05) picks its face on the input bodies while the face is being picked. The result view
  // comes back when the pick ends. A feature with a pick kind already shows its input above, so this is for the others.
  const facePicking = !pick && slots.slot === 'extent';
  useEffect(() => {
    if (!facePicking) return;
    const original = session.editing ? session.original : null;
    void modelling.beginInput(original ? original.id : null);
    workspaceStore.getState().setDialogResultShown(false);
    modelling.setResultShown(false);
    return () => {
      workspaceStore.getState().setDialogResultShown(true);
      modelling.setResultShown(true);
    };
  }, [facePicking]);
  // A plane chosen (from the list or the view) is the end too: the face pick ends when the plane changes. Keyed on the
  // plane's value, so asking for a face again after a plane is not cut short.
  const planeKey = draft.kind === 'extrude' && draft.plane ? JSON.stringify(draft.plane) : '';
  useEffect(() => {
    if (planeKey !== '' && slots.slot === 'extent') slots.enter('seeds', 'face');
    // Only a new plane ends the mode, as above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planeKey]);
  // One face is enough: the face pick ends when a face is picked, as the other single picks do.
  const extentCount = slots.picks.extent.length;
  useEffect(() => {
    if (slots.slot === 'extent' && extentCount > 0) slots.enter('seeds', 'face');
    // Only a new pick ends the mode; the slot's own state is not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extentCount]);

  // Live preview: each valid change is shown after a short pause. A change that is not valid discards the preview,
  // so the viewport never shows a result the dialog does not describe.
  const draftKey = JSON.stringify(draft) + '|' + picks.map((p) => `${p.bodyId}:${p.key}`).join(',') + '|' + JSON.stringify(repeatIn);
  useEffect(() => {
    if (!inputReady) return;
    if (timer.current) clearTimeout(timer.current);
    const mine = ++seq.current;
    timer.current = setTimeout(() => {
      if (mine !== seq.current) return;
      const r = buildDraft(draft, picks, ctx, repeatIn);
      if (!r.ok) {
        modelling.discardPreview();
        return;
      }
      void modelling.preview(previewLabel(session), changeFor(session, previewOf(r.feature), stepsBefore(draft, session, picks, ctx), stepsAfter(draft, session, r.feature))).then((o) => {
        if (mine === seq.current) setRefusal(o.status === 'refused' ? { code: o.code, message: o.message } : null);
      });
    }, PREVIEW_DELAY_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // The preview depends on the draft and the picks. The context is rebuilt on each render and is read here on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, env, inputReady]);

  // An extrude from a sketch on a face joins that face's body, and a reversed direction makes it a Cut (face-extrude.ts).
  // A field the user has set is kept. An edited feature keeps its own.
  const choices = useRef({ operation: session.editing, target: session.editing, flip: session.editing });
  const update = (patch: Partial<FeatureDraft>) => {
    setSubmitError(null);
    if ('operation' in patch) choices.current.operation = true;
    if ('target' in patch) choices.current.target = true;
    if ('flip' in patch) choices.current.flip = true;
    // Choosing the whole part to repeat shows its result, as ticking a feature does.
    if (repeatKind && 'whole' in patch && patch.whole) setResultView(true);
    const reversed = 'flip' in patch;
    setDraft((d) => {
      const merged = { ...d, ...patch } as FeatureDraft;
      if (session.editing || merged.kind !== 'extrude') return merged;
      return withFaceDefaults(merged, doc, choices.current, reversed);
    });
  };

  // A feature row ticks the feature as a seed. Unticking also drops the picked faces that belong to it.
  const toggleFeature = (id: Id) => {
    if (draft.kind !== 'pattern' && draft.kind !== 'mirror') return;
    const on = draft.seeds.includes(id) || faceFeatureIds.includes(id);
    if (!on) {
      update({ seeds: [...draft.seeds, id] } as Partial<FeatureDraft>);
      setResultView(true);
      return;
    }
    update({ seeds: draft.seeds.filter((x) => x !== id) } as Partial<FeatureDraft>);
    slots.setSlotPicks('seeds', slots.picks.seeds.filter((p) => featureOfFace(p) !== id));
  };
  const repeatProps: RepeatProps = {
    onPickFaces: () => {
      setResultView(false);
      slots.enter('seeds', 'face');
    },
    chosen: new Set(listSeeds),
    faceFeatures: new Set(faceFeatureIds),
    onToggle: toggleFeature,
    facePicks: slots.picks.seeds,
    // Names the feature that made the face (a hole's wall is the hole), and the body only when no feature is known.
    faceLabel: (p) => {
      const made = doc.features.find((f) => f.id === featureOfFace(p));
      return made ? `Face ${p.index + 1} of ${made.name}` : `Face ${p.index + 1} on ${bodyName(doc, p.bodyId)}`;
    },
    onRemoveFace: (p) => slots.setSlotPicks('seeds', slots.picks.seeds.filter((q) => !samePick(q, p))),
  };
  const axisPickView = axisPickTop ? axisPickOf(axisPickTop, geomOf(axisPickTop)) : null;

  // Rows of the feature list can fill this dialog's fields. The handler reads the latest draft and document, because it
  // is registered once. Its note says what was taken, or why a row does not fit the field.
  const [listNote, setListNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [refusal, setRefusal] = useState<{ code: string; message: string } | null>(null);
  const [pointNotice, setPointNotice] = useState<string | null>(null);
  const latest = useRef({ draft, doc, sketches, update });
  latest.current = { draft, doc, sketches, update };
  useEffect(() => {
    const offer = (item: ListItem): ListPickResult => {
      const { draft: d, doc: document, sketches: sk, update: set } = latest.current;
      const result = offerFromList(d, document, sk, item, set);
      setListNote({ text: result.message ?? `${item.name} chosen.`, ok: result.ok });
      return result;
    };
    setListPicker(offer);
    return () => setListPicker(null);
  }, []);

  const ok = async () => {
    if (busyOk || !inputReady) return;
    setAttempted(true);
    // OK takes what is typed now: a pending live preview is cancelled, not allowed to run after this one.
    if (timer.current) clearTimeout(timer.current);
    seq.current++;
    if (!result.ok) {
      // A field error already says it beside its field; the submit line repeats it only for a message no field shows.
      if (!Object.values(errors).includes(result.message)) setSubmitError(result.message);
      return;
    }
    setBusyOk(true);
    setSubmitError(null);
    try {
      const before = stepsBefore(draft, session, picks, ctx);
      let out = await modelling.preview(previewLabel(session), changeFor(session, result.feature, before, stepsAfter(draft, session, result.feature)));
      if (out.status === 'superseded') out = await modelling.preview(previewLabel(session), changeFor(session, result.feature, before, stepsAfter(draft, session, result.feature)));
      if (out.status === 'unchanged') {
        keepViewOfDialog();
        closeFeatureDialog();
        return;
      }
      if (out.status === 'refused') {
        setSubmitError(out.message);
        return;
      }
      if (out.status === 'superseded') {
        setSubmitError('The model changed while this was being checked. Press OK again.');
        return;
      }
      // The engine fails this feature. A new feature, or an edit that breaks a working one, is refused: nothing is committed,
      // the dialog stays open and says why. A feature that was already failing is committed as before, and the error stays
      // on the dialog, so a partial repair or a rename can be saved.
      const shown = out.status === 'shown' ? out.preview.features : {};
      const failed = [...before.map((f) => f.id), session.featureId].map((id) => shown[id]).find((x) => x?.state === 'error');
      const failure = failed && failed.state === 'error' ? plainFailure(failed.message, draft.name) : null;
      if (failure !== null && !failedAtOpen) {
        modelling.discardPreview();
        setSubmitError(failure);
        return;
      }
      const committed = await modelling.commitPreview();
      if (!committed.ok) {
        setSubmitError(committed.message);
        return;
      }
      keepViewOfDialog();
      if (failure !== null) {
        setSubmitError(failure);
        return;
      }
      closeFeatureDialog();
    } finally {
      setBusyOk(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeFeatureDialog();
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ok();
  };

  const kindLabel = dialogKindLabel(session.kind);
  const previewFeature = preview?.features[session.featureId];
  const previewStatus = previewFeature ? featureStatus(doc, { name: draft.name } as Feature, previewFeature) : null;
  // The engine's failure for this feature, placed beside its field when the engine says which one.
  const engineIssue: EngineIssue | null =
    previewFeature && previewFeature.state === 'error'
      ? { field: engineFieldOf(draft, previewFeature.code, previewFeature.message), message: plainFailure(previewFeature.message, draft.name) }
      : null;

  return (
    <form className="feature-dialog" aria-labelledby={titleId} data-testid="feature-dialog" data-kind={session.kind} onSubmit={onSubmit} onKeyDown={onKeyDown}>
      <header className="dialog-head">
        <span className="dialog-kind" title={`${session.editing ? 'Edit' : 'New'} ${kindLabel.toLowerCase()}`}>
          <Icon name={session.kind} size={14} />
          <span className="sr-only">{session.editing ? 'Edit' : 'New'} {kindLabel.toLowerCase()}</span>
        </span>
        <h2 id={titleId} className="dialog-title" title={draft.name || kindLabel}>
          {draft.name || kindLabel}
        </h2>
        <div className="dialog-actions">
          <ToolButton label="Cancel" shortcut="Esc" onActivate={() => closeFeatureDialog()} testId="dialog-cancel" className="dialog-cross">
            <Icon name="close" size={14} />
          </ToolButton>
          <ToolButton label="OK" onActivate={() => void ok()} disabled={busyOk} testId="dialog-ok" className="dialog-tick">
            <Icon name="check" size={15} />
          </ToolButton>
        </div>
      </header>

      {pick ? (
        <div className="view-toggle" role="radiogroup" aria-label="Viewport shows">
          <label className={`view-choice ${showResult ? '' : 'is-selected'}`}>
            <input type="radio" name="dialog-view" checked={!showResult} onChange={() => setResultView(false)} data-testid="view-input" />
            Input
          </label>
          <label className={`view-choice ${showResult ? 'is-selected' : ''}`}>
            <input type="radio" name="dialog-view" checked={showResult} onChange={() => setResultView(true)} data-testid="view-result" />
            Result
          </label>
        </div>
      ) : null}

      {listNote ? (
        <p className={listNote.ok ? 'dialog-list-note' : 'dialog-list-note is-refused'} role="status" data-testid="dialog-list-note">
          {listNote.text}
        </p>
      ) : null}

      {input.status === 'failed' ? (
        <p className="dialog-error" role="alert" data-testid="input-error">
          {input.message}
        </p>
      ) : null}

      <div className="dialog-fields">
        <TextField label="Name" testId="dialog-name" value={draft.name} onChange={(v) => update({ name: v })} error={errors.name} />

        {draft.kind === 'extrude' ? (
          <ExtrudeFields
            draft={draft}
            update={update as (p: Partial<ExtrudeDraft>) => void}
            errors={attempted ? errors : {}}
            env={env}
            doc={doc}
            sketches={sketches}
            bodies={bodies}
            facePick={extentPickTop}
            facePicking={slots.slot === 'extent'}
            onFacePicking={(v) => slots.enter(v ? 'extent' : 'seeds', 'face')}
          />
        ) : null}
        {draft.kind === 'revolve' ? (
          <RevolveFields draft={draft} update={update as (p: Partial<RevolveDraft>) => void} errors={attempted ? errors : {}} env={env} doc={doc} sketches={sketches} bodies={bodies} />
        ) : null}
        {draft.kind === 'sweep' ? (
          <SweepFields draft={draft} update={update as (p: Partial<SweepDraft>) => void} errors={attempted ? errors : {}} doc={doc} sketches={sketches} bodies={bodies} />
        ) : null}
        {draft.kind === 'loft' ? (
          <LoftFields draft={draft} update={update as (p: Partial<LoftDraft>) => void} errors={attempted ? errors : {}} doc={doc} sketches={sketches} bodies={bodies} />
        ) : null}
        {draft.kind === 'helix' ? (
          <HelixFields
            draft={draft}
            update={update as (p: Partial<HelixDraft>) => void}
            errors={attempted ? errors : {}}
            env={env}
            edgePicking={helixEdgePick}
            onPickEdge={() => {
              // The circular edge is on the body as it is before this helix: its input is loaded, as the other picking dialogs
              // load theirs when they open. Without it the view's edge pick finds no body and is dropped.
              const original = session.editing ? session.original : null;
              void modelling.beginInput(original ? original.id : null).then((res) => {
                if (!res.ok) {
                  setInput({ status: 'failed', message: res.message });
                  return;
                }
                setInputIds(modelling.inputBodyIds());
                setHelixEdgePick(true);
                setDialogPickKind('edge');
              });
            }}
            onCancelEdge={() => {
              setHelixEdgePick(false);
              setDialogPickKind(null);
            }}
            onClearEdge={() => update({ startEdge: undefined } as Partial<FeatureDraft>)}
          />
        ) : null}
        {draft.kind === 'fillet' || draft.kind === 'chamfer' ? (
          <>
            <PickList title="Edges" kind="edge" picks={picks} error={attempted ? errors.edges : undefined} doc={doc} resultShown={showResult} onShow={(p) => showPick(p, setResultView)} />
            <ScalarField
              label={draft.kind === 'fillet' ? 'Radius' : 'Distance'}
              testId="field-size"
              text={(draft as EdgeDraft).size}
              dim={LENGTH}
              env={env}
              error={errors.size}
              onChange={(v) => update({ size: v } as Partial<EdgeDraft>)}
            />
          </>
        ) : null}
        {draft.kind === 'hole' ? (
          <HoleFields
            draft={draft}
            update={update as (p: Partial<HoleDraft>) => void}
            errors={attempted ? errors : {}}
            issue={engineIssue}
            env={env}
            doc={doc}
            sketches={sketches}
            bodies={bodies}
            notice={pointNotice}
            onTogglePoint={(sketchId, pointId) => togglePoint(draft, sketchId, pointId, update, setPointNotice)}
            onTakeSketch={(sketchId) => takeSketch(doc, sketchId, update, setPointNotice)}
          />
        ) : null}
        {draft.kind === 'pattern' ? (
          <PatternFields
            draft={draft}
            update={update as (p: Partial<PatternDraft>) => void}
            errors={attempted ? errors : {}}
            issue={engineIssue}
            env={env}
            doc={doc}
            bodies={bodies}
            repeat={repeatProps}
            axisPick={axisPickView}
            axisPicking={slots.slot === 'axis'}
            axisKind={axisKind}
            onAxisPicking={(v) => {
              if (v) setResultView(false);
              slots.enter(v ? 'axis' : 'seeds', v ? axisKind : 'face');
            }}
            onAxisKind={(k) => {
              setAxisKind(k);
              slots.setSlotPicks('axis', []);
              if (slots.slot === 'axis') slots.enter('axis', k);
            }}
            onAxisLabel={(p) => `${p.topo === 'edge' ? 'Edge' : 'Face'} ${p.index + 1} on ${bodyName(doc, p.bodyId)}`}
            onClearAxis={() => slots.setSlotPicks('axis', [])}
          />
        ) : null}
        {draft.kind === 'mirror' ? (
          <MirrorFields
            draft={draft}
            update={update as (p: Partial<MirrorDraft>) => void}
            errors={attempted ? errors : {}}
            issue={engineIssue}
            doc={doc}
            bodies={bodies}
            repeat={repeatProps}
            planeLabel={planePickTop ? `Face ${planePickTop.index + 1} on ${bodyName(doc, planePickTop.bodyId)}` : null}
            planePicking={slots.slot === 'plane'}
            onPlanePicking={(v) => {
              if (v) setResultView(false);
              slots.enter(v ? 'plane' : 'seeds', 'face');
            }}
          />
        ) : null}
        {draft.kind === 'boolean' ? (
          <CombineFields
            draft={draft}
            update={update as (p: Partial<CombineDraft>) => void}
            errors={attempted ? errors : {}}
            issue={null}
            doc={doc}
            bodies={combineBodies}
            onChoose={() => setResultView(true)}
          />
        ) : null}
        {draft.kind === 'thread' ? (
          <ThreadFields
            draft={draft}
            update={update as (p: Partial<ThreadDraft>) => void}
            errors={attempted ? errors : {}}
            doc={doc}
            env={env}
            faceLabel={picks.length > 0 && draft.subject?.kind !== 'hole' ? `Face ${picks[picks.length - 1]!.index + 1} on ${bodyName(doc, picks[picks.length - 1]!.bodyId)} (round)` : null}
            diameter={threadDiameter(draft, picks, ctx, doc, env)}
            holes={doc.features.flatMap((f) => { const p = f.kind === 'hole' ? f.points?.[0] : undefined; return f.kind === 'hole' && p !== undefined ? [{ id: f.id, name: f.name, point: p }] : []; })}
          />
        ) : null}
        {draft.kind === 'standardPart' ? (
          <StandardPartFields draft={draft} update={update as (p: Partial<StandardPartDraft>) => void} errors={attempted ? errors : {}} doc={docBefore} env={env} seats={sitsOnFace(draft.part) ? [] : seatsOf(picks, ctx)} wall={sitsOnFace(draft.part) ? wallUnder(picks, ctx) : undefined} editing={session.editing} />
        ) : null}
        {draft.kind === 'cable' ? (
          <>
            <CableFields draft={draft} update={update as (p: Partial<CableDraft>) => void} errors={errors} attempted={attempted} env={env} picked={picks.length} doc={docBefore} parts={session.editing ? [] : inputIds} />
            {picks.length > 0 ? <PickList title="Faces" kind="face" picks={picks} doc={docBefore} resultShown={showResult} onShow={(p) => showPick(p, setResultView)} /> : null}
          </>
        ) : null}
        {draft.kind === 'place' && fit ? (
          <>
            <PlaceFields
              draft={draft}
              update={update as (p: Partial<PlaceDraft>) => void}
              errors={attempted ? errors : {}}
              doc={docBefore}
              env={env}
              fit={fit}
              picks={picks}
              setPicks={(list) => workspaceStore.getState().setDialogPicks(list)}
              parts={inputReady ? inputIds.length : 2}
              editing={session.editing}
              resultShown={showResult}
              onPickMore={() => setResultView(false)}
            />
            {picks.length > 0 ? <PickList title="Faces" kind="face" picks={picks} doc={docBefore} resultShown={showResult} onShow={(p) => showPick(p, setResultView)} /> : null}
          </>
        ) : null}
        {draft.kind === 'split' ? (
          <SplitFields
            draft={draft}
            update={update as (p: Partial<SplitDraft>) => void}
            errors={attempted ? errors : {}}
            doc={doc}
            bodies={combineBodies}
            faceLabel={picks.length > 0 ? `Face ${picks[picks.length - 1]!.index + 1} on ${bodyName(doc, picks[picks.length - 1]!.bodyId)}` : null}
          />
        ) : null}
        {draft.kind === 'move' ? (
          <MoveFields draft={draft} update={update as (p: Partial<MoveDraft>) => void} errors={attempted ? errors : {}} env={env} doc={doc} bodies={bodiesBeforeStep} />
        ) : null}
        {draft.kind === 'rotate' ? (
          <RotateFields draft={draft} update={update as (p: Partial<RotateDraft>) => void} errors={attempted ? errors : {}} env={env} doc={doc} bodies={bodiesBeforeStep} />
        ) : null}
        {draft.kind === 'scale' ? (
          <ScaleFields draft={draft} update={update as (p: Partial<ScaleDraft>) => void} errors={attempted ? errors : {}} env={env} doc={doc} bodies={bodiesBeforeStep} />
        ) : null}
        {draft.kind === 'shell' ? (
          <>
            <PickList title="Open faces" kind="face" picks={picks} error={attempted ? errors.faces : undefined} doc={doc} resultShown={showResult} onShow={(p) => showPick(p, setResultView)} />
            <ScalarField label="Thickness" testId="field-thickness" text={(draft as ShellDraft).thickness} dim={LENGTH} env={env} error={errors.thickness} onChange={(v) => update({ thickness: v } as Partial<ShellDraft>)} />
            <p className="field-note">Direction: inward. The wall grows into the solid.</p>
          </>
        ) : null}
        {draft.kind === 'thicken' || draft.kind === 'draft' ? (
          <PickList title="Faces" kind="face" picks={picks} error={attempted ? errors.faces : undefined} doc={doc} resultShown={showResult} onShow={(p) => showPick(p, setResultView)} />
        ) : null}
        {draft.kind === 'thicken' ? (
          <ThickenFields
            draft={draft}
            update={update as (p: Partial<ThickenDraft>) => void}
            errors={attempted ? errors : {}}
            env={env}
            body={picks[0]?.bodyId ?? ''}
            faceCount={picks.length}
            doc={doc}
          />
        ) : null}
        {draft.kind === 'draft' ? (
          <TiltFields
            draft={draft}
            update={update as (p: Partial<TiltDraft>) => void}
            errors={attempted ? errors : {}}
            env={env}
            doc={doc}
            body={picks[0]?.bodyId ?? ''}
            faceCount={picks.length}
          />
        ) : null}
        {draft.kind === 'rib' ? (
          <RibFields draft={draft} update={update as (p: Partial<RibDraft>) => void} errors={attempted ? errors : {}} env={env} doc={doc} bodies={bodiesBeforeStep} />
        ) : null}
        {draft.kind === 'surface' ? (
          <SurfaceFields draft={draft} update={update as (p: Partial<SurfaceDraft>) => void} errors={attempted ? errors : {}} env={env} doc={doc} />
        ) : null}
      </div>

      <div className="dialog-status" role="status" aria-live="polite" data-testid="dialog-status">
        {submitError ? (
          <p className="dialog-error" role="alert" data-testid="dialog-error">
            {submitError}
          </p>
        ) : refusal && !engineIssue?.field ? (
          <p className="dialog-error" role="alert" data-testid="dialog-refused">{sentence(refusal.message)}</p>
        ) : !result.ok ? (
          Object.values(errors).includes(result.message) ? null : <p className="dialog-hint">{result.message}</p>
        ) : previewStatus && previewStatus.tone !== 'ok' ? (
          <p className="dialog-error" role="alert" data-testid="dialog-preview-error">
            {previewStatus.label}. {sentence(previewStatus.detail ?? '')}
          </p>
        ) : preview ? (
          <p className="dialog-ok" data-testid="dialog-preview-ok">
            Preview builds. Press OK to apply.
          </p>
        ) : (
          <p className="dialog-hint">Checking the change.</p>
        )}
      </div>

    </form>
  );
}

/** The text as one sentence: a full stop is added when the message has none. */
function sentence(text: string): string {
  const t = text.trim();
  return t === '' || /[.!?]$/.test(t) ? t : `${t}.`;
}

function previewLabel(session: Session): string {
  return session.editing ? `Edit ${session.kind}` : `New ${session.kind}`;
}

/** The document change that makes the feature: added at the end of the tree, or replacing the edited feature. */
function changeFor(session: Session, feature: Feature, before: readonly Feature[] = [], after: readonly Feature[] = []): (doc: ReturnType<typeof modelling.getState>['document']) => ReturnType<typeof modelling.getState>['document'] {
  if (session.editing) return (d) => editFeature(d, session.featureId, () => feature);
  if (feature.kind === 'hole') return (d) => addHole(d, feature);
  if (feature.kind === 'pattern') return (d) => (feature.spec.type === 'mirror' ? addMirror(d, feature) : addPattern(d, feature));
  return (d) => [...before, feature, ...after].reduce((doc, f) => addFeature(doc, f), d);
}

/** Points of one sketch, by id, as the document stores them (construction points are not offered). */
function pointIdsOf(doc: ReturnType<typeof modelling.getState>['document'], sketchId: Id): Id[] {
  const f = doc.features.find((x) => x.id === sketchId);
  if (!f || f.kind !== 'sketch') return [];
  return separatePoints(f.entities).map((e) => e.id);
}

/** A click on a point: it is added or removed. A point of another sketch starts the choice again, with a note saying so. */
function togglePoint(draft: HoleDraft, sketchId: Id, pointId: Id, update: (p: Partial<FeatureDraft>) => void, note: (n: string | null) => void): void {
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
function takeSketch(doc: ReturnType<typeof modelling.getState>['document'], sketchId: Id, update: (p: Partial<FeatureDraft>) => void, note: (n: string | null) => void): void {
  update({ sketchId, points: pointIdsOf(doc, sketchId) } as Partial<FeatureDraft>);
  note(null);
}

/** A pattern or a mirror that already repeats something (a seed, or the whole part): it opens on its result. */
function repeatHasWork(d: FeatureDraft): boolean {
  return (d.kind === 'pattern' || d.kind === 'mirror') && (d.whole || d.seeds.length > 0);
}

/** The selected sketch when it has points, else the most recently finished sketch that has points; null when none has. */
function sketchWithPoints(doc: ReturnType<typeof modelling.getState>['document'], selectedId: Id | null, sketchIds: readonly Id[]): Id | null {
  const hasPoints = (id: Id) => pointIdsOf(doc, id).length > 0;
  if (selectedId && sketchIds.includes(selectedId) && hasPoints(selectedId)) return selectedId;
  return [...sketchIds].reverse().find(hasPoints) ?? null;
}

/** What a repeat is built from, read from the dialog's picks: the seed features, and the axis or plane. */
interface RepeatInputs {
  readonly seedIds: readonly Id[];
  readonly axis: AxisChoice;
  readonly plane: PlaneChoice;
  /** The face an up-to-face extrusion goes to, picked in the view (P4-05). */
  readonly extent: TopoPick | undefined;
}

/** The field an engine failure belongs to, for the kind of feature being edited. */
function engineFieldOf(draft: FeatureDraft, code: string, message: string): EngineIssue['field'] {
  if (draft.kind === 'hole') return holeFieldOf(code, draft.head, message);
  if (draft.kind === 'pattern') return patternFieldOf(code);
  if (draft.kind === 'mirror') return mirrorFieldOf(code);
  return undefined;
}

/** The holes behind the picked faces, as the view shows them. */
function seatsOf(picks: readonly Pick[], ctx: BuildContext): (Seat | null)[] {
  return picks.map((p) => anySeatOfPick(p, ctx, bodyCatalog.getState().bodies[p.bodyId]));
}

/** The wall that was clicked last. One dialog sets one motor. */
function wallUnder(picks: readonly Pick[], ctx: BuildContext): MotorWall | null | undefined {
  const pick = picks.at(-1);
  return pick && wallOfPick(pick, ctx, bodyCatalog.getState().bodies[pick.bodyId]);
}

/** Steps that go in with a new feature, just after it. */
function stepsAfter(draft: FeatureDraft, session: Session, feature: Feature): Feature[] {
  const room = draft.kind === 'cable' && feature.kind === 'cable' && !session.editing ? roomFor(draft, feature) : undefined;
  return room ? [room] : [];
}

/** Steps that go in with a new feature, just before it. */
function stepsBefore(draft: FeatureDraft, session: Session, picks: readonly Pick[], ctx: BuildContext): Feature[] {
  return draft.kind === 'standardPart' && !session.editing ? [...openingsFor(draft, wallUnder(picks, ctx), ctx), ...(sitsOnFace(draft.part) ? [] : placesFor(draft, seatsOf(picks, ctx), ctx))] : [];
}

function buildDraft(draft: FeatureDraft, picks: Pick[], ctx: BuildContext, repeat: RepeatInputs): BuildResult {
  switch (draft.kind) {
    case 'extrude':
      return buildExtrude(draft, ctx, repeat.extent);
    case 'revolve':
      return buildRevolve(draft, ctx);
    case 'fillet':
    case 'chamfer':
      return buildEdgeOp(draft, picks, ctx);
    case 'shell':
      return buildShell(draft, picks, ctx);
    case 'hole':
      return buildHole(draft, ctx);
    case 'pattern':
      return buildPattern(draft, repeat.seedIds, repeat.axis, ctx);
    case 'mirror':
      return buildMirror(draft, repeat.seedIds, repeat.plane, ctx);
    case 'boolean':
      return buildCombine(draft, ctx);
    case 'sweep':
      return buildSweep(draft, ctx);
    case 'loft':
      return buildLoft(draft, ctx);
    case 'helix':
      return buildHelix(draft, ctx);
    case 'split':
      return buildSplit(draft, ctx, picks[picks.length - 1]);
    case 'thread':
      return buildThread(draft, ctx, picks[picks.length - 1], diameterOfSubject(draft.subject, ctx.doc, ctx.env));
    case 'move':
      return buildMove(draft, ctx);
    case 'rotate':
      return buildRotate(draft, ctx);
    case 'scale':
      return buildScale(draft, ctx);
    case 'thicken':
      return buildThicken(draft, picks, ctx);
    case 'draft':
      return buildTilt(draft, picks, ctx);
    case 'rib':
      return buildRib(draft, ctx);
    case 'surface':
      return buildSurface(draft, ctx);
    case 'cable':
      return buildCable(draft, picks, ctx);
    case 'place':
      return buildPlace(draft, picks, ctx);
    case 'standardPart':
      return sitsOnFace(draft.part) ? buildMotor(draft, wallUnder(picks, ctx), ctx) : buildStandardPart(draft, seatsOf(picks, ctx), ctx);
  }
}

function ExtrudeFields({
  draft,
  update,
  errors,
  env,
  doc,
  sketches,
  bodies,
  facePick,
  facePicking,
  onFacePicking,
}: {
  draft: ExtrudeDraft;
  update: (p: Partial<ExtrudeDraft>) => void;
  errors: FieldErrors;
  env: ReturnType<typeof envFromValues>;
  doc: ReturnType<typeof modelling.getState>['document'];
  sketches: ReturnType<typeof modelling.getState>['sketches'];
  bodies: ReturnType<typeof modelling.getState>['bodies'];
  /** The face picked in the view for an up-to-face extent, if any. */
  facePick: TopoPick | undefined;
  facePicking: boolean;
  onFacePicking: (v: boolean) => void;
}) {
  const throughAll = draft.extent === 'throughAll';
  const upToFace = draft.extent === 'toFace';
  const faceLabel = facePick
    ? `Face ${facePick.index + 1} on ${bodyName(doc, facePick.bodyId)}`
    : draft.faceRef
      ? 'The face this feature was made to. Pick a face to change it.'
      : null;
  // A plane chosen (from the list or the view) is the end when no face is picked in the view.
  const planeLabel = !facePick && draft.plane ? `Up to ${splitPlaneName(draft.plane, doc, null)}` : null;
  return (
    <>
      <ProfileList label="Profile" profiles={draft.profiles} error={errors.profiles} doc={doc} sketches={sketches} onChange={(profiles) => update({ profiles })} />
      <div className="dialog-row">
        <FieldShell id="extent-select" label="End condition">
          <select id="extent-select" className="dialog-input" value={draft.extent} data-testid="field-extent" onChange={(e) => update({ extent: e.target.value as ExtrudeDraft['extent'] })}>
            <option value="blind">Distance</option>
            <option value="throughAll">Through all</option>
            <option value="toFace">Up to a face or plane</option>
          </select>
        </FieldShell>
        <FieldShell id="direction-select" label="Direction" error={errors.direction}>
          <select
            id="direction-select"
            className="dialog-input"
            value={draft.direction}
            data-testid="field-direction"
            aria-describedby={errors.direction ? 'direction-select-error' : undefined}
            onChange={(e) => update({ direction: e.target.value as ExtrudeDraft['direction'] })}
          >
            <option value="oneSide">One side</option>
            <option value="symmetric" disabled={upToFace}>
              Symmetric
            </option>
            <option value="twoSided" disabled={throughAll || upToFace}>
              Two sides
            </option>
          </select>
        </FieldShell>
      </div>
      {draft.direction !== 'symmetric' ? (
        <label className="check-row">
          <input type="checkbox" checked={draft.flip} data-testid="field-flip" onChange={(e) => update({ flip: e.target.checked })} />
          Reverse direction
        </label>
      ) : null}
      {upToFace ? (
        <>
          <FieldShell id="extent-face" label="Face or plane" error={errors.face}>
            <button type="button" className="btn plane-pick" aria-pressed={facePicking} data-testid="field-face-pick" onClick={() => onFacePicking(!facePicking)}>
              {facePicking ? 'Stop picking' : 'Pick a flat face in the view'}
            </button>
            <p className="field-note" data-testid="field-face-label">
              {facePicking ? 'Click a flat face of the part in the view, or a plane. Escape stops picking.' : (planeLabel ?? faceLabel ?? 'No face or plane picked yet. A plane can also be clicked in the feature list.')}
            </p>
          </FieldShell>
          <ScalarField label="Extra distance beyond the face" testId="field-offset" text={draft.offset} dim={LENGTH} env={env} error={errors.offset} onChange={(v) => update({ offset: v })} />
        </>
      ) : null}
      {!throughAll && !upToFace ? (
        <ScalarField label={draft.direction === 'symmetric' ? 'Distance (both sides)' : 'Distance'} testId="field-distance" text={draft.distance} dim={LENGTH} env={env} error={errors.distance} onChange={(v) => update({ distance: v })} />
      ) : null}
      {draft.direction === 'twoSided' && !throughAll && !upToFace ? (
        <ScalarField label="Second distance" testId="field-distance2" text={draft.distance2} dim={LENGTH} env={env} error={errors.distance2} onChange={(v) => update({ distance2: v })} />
      ) : null}
      <OperationFields operation={draft.operation} target={draft.target} error={errors.target} doc={doc} bodies={bodies} onChange={(p) => update(p)} />
    </>
  );
}

function RevolveFields({
  draft,
  update,
  errors,
  env,
  doc,
  sketches,
  bodies,
}: {
  draft: RevolveDraft;
  update: (p: Partial<RevolveDraft>) => void;
  errors: FieldErrors;
  env: ReturnType<typeof envFromValues>;
  doc: ReturnType<typeof modelling.getState>['document'];
  sketches: ReturnType<typeof modelling.getState>['sketches'];
  bodies: ReturnType<typeof modelling.getState>['bodies'];
}) {
  const profileSketch = draft.profiles[0]?.sketchId;
  const sketch = profileSketch ? doc.features.find((f) => f.id === profileSketch) : undefined;
  const lines = sketch && sketch.kind === 'sketch' ? axisLinesOf(sketch.entities) : [];
  return (
    <>
      <ProfileList label="Profile" profiles={draft.profiles} error={errors.profiles} doc={doc} sketches={sketches} onChange={(profiles) => update({ profiles })} />
      <AxisChoice
        lines={lines}
        plane={sketch && sketch.kind === 'sketch' ? sketch.plane : null}
        value={draft.axisLine}
        error={errors.axis}
        disabled={!profileSketch}
        hint={profileSketch ? undefined : 'Choose a profile first.'}
        onChoose={(id) => update({ axisSketch: profileSketch ?? '', axisLine: id })}
      />
      <ScalarField label="Angle" testId="field-angle" text={draft.angle} dim={ANGLE} env={env} error={errors.angle} onChange={(v) => update({ angle: v })} />
      <OperationFields operation={draft.operation} target={draft.target} error={errors.target} doc={doc} bodies={bodies} onChange={(p) => update(p)} />
    </>
  );
}

/**
 * The revolve axis: one of the sketch's lines, each described by number, length and direction. Hovering or focusing a
 * choice highlights that line in the viewport.
 */
function AxisChoice({
  lines,
  plane,
  value,
  error,
  disabled,
  hint,
  onChoose,
}: {
  lines: readonly AxisLine[];
  plane: Extract<Feature, { kind: 'sketch' }>['plane'] | null;
  value: string;
  error?: string | undefined;
  disabled: boolean;
  hint?: string | undefined;
  onChoose: (id: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const shown = hovered ?? focused;
  const target = shown === null ? null : (lines.find((l) => l.id === shown) ?? null);
  const segment = target && plane ? axisWorldSegment(plane, target.start, target.end) : null;
  // Keyed by the coordinates, so that a re-render with the same line does not redraw it.
  const segmentKey = segment ? segment.flat().join(',') : '';
  // The highlight is drawn while a choice is hovered or focused, and removed when neither is.
  useEffect(() => {
    if (!segment) return;
    return showSegment(segment) ?? undefined;
    // The segment is identified by segmentKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segmentKey]);

  const message = error ?? hint;
  return (
    <fieldset className={`dialog-fieldset ${error ? 'has-error' : ''}`} disabled={disabled} aria-describedby={message ? 'axis-message' : undefined}>
      <legend>Axis</legend>
      {lines.length === 0 ? (
        <p className="field-hint" data-testid="axis-empty">
          {disabled ? 'Choose a profile first.' : 'The sketch has no lines to revolve around.'}
        </p>
      ) : (
        <div className="axis-list" role="radiogroup" aria-label="Axis line" data-testid="field-axis">
          {lines.map((l) => (
            <label
              key={l.id}
              className={`axis-choice ${value === l.id ? 'is-selected' : ''}`}
              onPointerEnter={() => setHovered(l.id)}
              onPointerLeave={() => setHovered(null)}
            >
              <input
                type="radio"
                name="axis-line"
                value={l.id}
                checked={value === l.id}
                data-testid={`axis-${l.id}`}
                onFocus={() => setFocused(l.id)}
                onBlur={() => setFocused(null)}
                onChange={() => onChoose(l.id)}
              />
              <span>{l.label}</span>
            </label>
          ))}
        </div>
      )}
      {message ? (
        <p className={error ? 'field-error' : 'field-hint'} id="axis-message" role={error ? 'alert' : undefined} data-testid={error ? 'axis-error' : undefined}>
          {message}
        </p>
      ) : null}
    </fieldset>
  );
}


/**
 * Takes a feature-list row into the dialog. A sketch fills the Profile of an extrude or revolve, with its first closed
 * region. Anything else is refused with the reason, and the draft is left as it was.
 */
function offerFromList(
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

/** Shows a pick in the viewport: switches to the input view, then highlights it. */
/** Shows a pick in the viewport: switches to the input view, then highlights it. */
function showPick(pick: TopoPick, setResultView: (v: boolean) => void): void {
  setResultView(false);
  workspaceStore.getState().select({ kind: pick.kind, bodyId: pick.bodyId, index: pick.index, key: pick.key });
}

/** The picks of the dialog as a list, each with Show and Remove. The count says how many are picked. */
function PickList({
  title,
  kind,
  picks,
  error,
  doc,
  resultShown,
  onShow,
}: {
  title: string;
  kind: 'edge' | 'face';
  picks: readonly TopoPick[];
  error?: string | undefined;
  doc: ReturnType<typeof modelling.getState>['document'];
  resultShown: boolean;
  onShow: (pick: TopoPick) => void;
}) {
  const noun = kind === 'edge' ? 'edge' : 'face';
  const word = kind === 'edge' ? 'Edge' : 'Face';
  return (
    <fieldset className="dialog-fieldset">
      <legend>
        {title} <span className="muted" data-testid={`${kind}-count`}>({picks.length} picked)</span>
      </legend>
      {picks.length === 0 ? (
        <p className="field-hint" data-testid={`${kind}-empty`}>
          {resultShown ? `Switch to Input to pick ${noun}s.` : `Click ${noun}s in the viewport to pick them. Click a picked ${noun} again to remove it.`}
        </p>
      ) : (
        <ul className="pick-list" aria-label={`Picked ${title.toLowerCase()}`}>
          {picks.map((p, n) => (
            <li key={p.key} className="pick-item">
              <span>
                {word} {p.index + 1} on {bodyName(doc, p.bodyId)}
                {resultShown ? null : <span className="muted"> · {describeTopology(p)}</span>}
              </span>
              <span className="pick-actions">
                <button type="button" className="link-button" aria-label={`Show ${noun} ${p.index + 1} in the viewport`} data-testid={`show-${kind}-${n}`} onClick={() => onShow(p)}>
                  Show
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${noun} ${p.index + 1}`}
                  data-testid={`remove-${kind}-${n}`}
                  onClick={() => workspaceStore.getState().togglePick(p)}
                >
                  <Icon name="close" size={12} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {resultShown && picks.length > 0 ? <p className="field-note">The result is shown. Switch to Input to change these {noun}s.</p> : null}
      {error ? (
        <p className="field-error" role="alert" data-testid={`${kind}-error`}>
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** A short description of a picked face or edge, from the shown body's descriptors. Only meaningful on the input view. */
function describeTopology(item: TopoPick): string {
  const mesh = bodyCatalog.getState().bodies[item.bodyId];
  if (!mesh) return 'not shown';
  if (item.kind === 'edge') {
    const e = mesh.edges[item.index];
    return e ? `${e.descriptor.curve === 'line' ? 'straight' : e.descriptor.curve} edge` : 'edge';
  }
  const f = mesh.faces[item.index];
  return f ? `${f.descriptor.surface} face` : 'face';
}


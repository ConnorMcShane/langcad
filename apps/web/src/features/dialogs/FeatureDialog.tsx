// The feature dialog, shown at the top of the left panel the way Onshape shows its feature editors. One component serves
// extrude, revolve, fillet, chamfer and shell, for a new feature or an edit. While it is open:
//   - every valid change is previewed in the viewport (the modelling layer draws it, the dialog only asks for it);
//   - picks are the dialog's own list (edges or faces, as the kind needs), made by clicking the input body; each is listed
//     with Show and Remove, and it is kept by key so a preview that consumes it does not lose it;
//   - OK commits the preview as one undo step; Cancel, Escape and a click on the dialog's close button discard it.
// Every number field takes an expression, a parameter name or a number with a unit (see feature-forms.ts).

import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { type Feature, type Id, LENGTH, type TopoRef } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { withFaceDefaults } from './face-extrude';
import {
  type BuildContext,
  type EdgeDraft,
  type StoredRef,
  envFromValues,
  type ExtrudeDraft,
  type FeatureDraft,
  type FieldErrors,
  type RevolveDraft,
  type ShellDraft,
} from '../../modelling/feature-forms';
import { featureStatus, plainFailure } from '../../modelling/feature-model';
import type { HoleDraft } from '../../modelling/hole-forms';
import { axisChoiceOf, axisPickOf, type MirrorDraft, type PatternDraft, planeChoiceOf, seedIdsOf } from '../../modelling/pattern-forms';
import { clearViewOfDialog, keepViewOfDialog } from './dialog-view';
import { CombineFields } from './CombineFields';
import type { CombineDraft } from '../../modelling/combine-forms';
import type { SplitDraft } from '../../modelling/split-forms';
import { previewOf, type ThreadDraft } from '../../modelling/thread-forms';
import { ThreadFields } from './ThreadFields';
import { StandardPartFields } from './StandardPartFields';
import { fillsHoles, sitsOnFace, type StandardPartDraft } from '../../modelling/standard-part-forms';
import { CableFields } from './CableFields';
import { LettersFields } from './LettersFields';
import { sizeOnFace, type TextDraft } from '../../modelling/text-forms';
import { PlaceFields } from './PlaceFields';
import type { CableDraft } from '../../modelling/cable-forms';
import { fitOf, pairsOf, type PlaceDraft } from '../../modelling/place-forms';
import { MoveFields, RotateFields, ScaleFields } from './TransformFields';
import { ThickenFields, TiltFields } from './ThickenFields';
import { RibFields, SurfaceFields } from './RibFields';
import type { ThickenDraft, TiltDraft } from '../../modelling/thicken-draft-forms';
import type { RibDraft, SurfaceDraft } from '../../modelling/rib-surface-forms';
import type { MoveDraft, RotateDraft, ScaleDraft } from '../../modelling/transform-forms';
import { SplitFields } from './SplitFields';
import { type EngineIssue, HoleFields } from './HoleFields';
import { SweepFields } from './SweepFields';
import { LoftFields } from './LoftFields';
import { HelixFields } from './HelixFields';
import type { SweepDraft } from '../../modelling/sweep-forms';
import type { LoftDraft } from '../../modelling/loft-forms';
import type { HelixDraft } from '../../modelling/helix-forms';
import { MirrorFields, PatternFields, type RepeatProps } from './PatternFields';
import { samePick, usePickSlots } from './pick-slots';
import { tangentChainOf } from './sweep-edge-chain';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';
import { bodyCatalog } from '../../viewport/body-catalog';
import { closeFeatureDialog, type ListItem, type ListPickResult, pickKindOf, setDialogPickKind, setListPicker } from './dialog-session';
import { bodyName, ScalarField, TextField } from './fields';
import type { TopoPick } from '../../model/selection';
import { dialogKindLabel, makeSession, previewLabel, repeatHasWork, restoreStoredPicks, type Session, storedRefsOf } from './dialog-start';
import { buildDraft, changeFor, engineFieldOf, type RepeatInputs, seatsOf, stepsAfter, stepsBefore, threadDiameter, wallUnder, flatUnder } from './dialog-build';
import { offerFromList, takeSketch, togglePoint } from './dialog-offers';
import { ExtrudeFields } from './ExtrudeFields';
import { RevolveFields } from './RevolveFields';
import { PickList, showPick } from './PickList';

const PREVIEW_DELAY_MS = 180;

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

  const [stored, setStored] = useState<readonly StoredRef[]>([]);
  const ctx: BuildContext = {
    doc,
    featureId: session.featureId,
    env,
    refOf: (p, kind) => {
      const now = modelling.inputTopoRef(p.bodyId, kind, p.key);
      // What the program said for this pick stays as it was said, with the shape as it is measured now.
      const said = stored.find((x) => x.picks.length === 1 && x.picks[0]!.bodyId === p.bodyId && x.picks[0]!.key === p.key)?.ref;
      return now && said?.type === kind ? { ...said, fingerprint: now.fingerprint } : now;
    },
    stored,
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
  // And letters, once they have a face to stand on.
  const lettersStand = draft.kind === 'text' && picks.length > 0 && draft.words.trim() !== '';
  useEffect(() => {
    if (lettersStand) setResultView(true);
  }, [lettersStand]);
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
      setInputIds(modelling.inputBodyIds());
      const again = storedRefsOf(original).map(({ ref, body }) => ({ ref, picks: modelling.inputPicksFor(pick, [ref], body) }));
      setStored(again);
      workspaceStore.getState().setDialogPicks(again.flatMap((a) => a.picks).filter((p, i, all) => all.findIndex((q) => q.bodyId === p.bodyId && q.key === p.key) === i));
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
    if (session.kind !== 'hole' && session.kind !== 'pattern' && session.kind !== 'mirror' && session.kind !== 'standardPart' && session.kind !== 'place' && session.kind !== 'cable' && session.kind !== 'text') return;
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
            {stored.some((s) => s.ref.query && s.picks.length > 1 && s.picks.every((p) => picks.some((q) => q.bodyId === p.bodyId && q.key === p.key))) ? (
              <p className="field-note" data-testid="edges-by-rule">The program chooses these edges by a rule. Click an edge to choose them one by one instead.</p>
            ) : null}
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
            draft={picks.length > 0 ? { ...draft, target: picks[picks.length - 1]!.bodyId, ...(draft.subject?.kind === 'hole' ? { subject: null } : {}) } : draft}
            update={(p: Partial<ThreadDraft>) => {
              // The last choice counts: a hole from the list takes the place of a face that was clicked.
              if (p.subject) workspaceStore.getState().setDialogPicks([]);
              (update as (p: Partial<ThreadDraft>) => void)(p);
            }}
            errors={attempted ? errors : {}}
            doc={doc}
            env={env}
            faceLabel={picks.length > 0 ? `Face ${picks[picks.length - 1]!.index + 1} on ${bodyName(doc, picks[picks.length - 1]!.bodyId)} (round)` : null}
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
        {draft.kind === 'text' ? (
          <>
            <LettersFields draft={draft} update={update as (p: Partial<TextDraft>) => void} errors={errors} attempted={attempted} env={env} faced={picks.length} fits={sizeOnFace(draft, flatUnder(picks, ctx), env)} />
            {picks.length > 0 ? <PickList title="Faces" kind="face" picks={picks.slice(-1)} doc={docBefore} resultShown={showResult} onShow={(p) => showPick(p, setResultView)} /> : null}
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

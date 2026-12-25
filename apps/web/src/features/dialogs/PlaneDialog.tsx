// The plane dialog (P5-01, P5-01c). A plane is made in one of two ways. Offset: it lies at a distance from its base, an
// origin plane, a plane built before it, or a flat face picked in the view. Angle: the base turns by an angle about an axis,
// an origin axis, or a straight edge or cylinder picked in the view. Each takes a length or an angle as a number, a
// parameter name or a formula, and Flip puts the plane on the other side. Each valid change is previewed in the viewport;
// OK commits it, Cancel and Escape leave no trace. The document decides what is valid: its refusal is shown beside the field.

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { ANGLE, LENGTH, addOffsetPlane, angledPlaneFeature, offsetPlaneFeature, renameFeature, setReferencePlaneSpec, type AxisRef, type ModelDocument, type PlaneRef, type ReferencePlaneFeature, type ReferencePlaneSpec } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { envFromValues } from '../../modelling/feature-forms';
import type { PlaneDialogState } from '../../state/workspace-store';
import { workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';
import { closePlaneDialog } from './dialog-session';
import type { OriginPlane } from '@cad/document';
import { clearViewOfDialog, keepViewOfDialog } from './dialog-view';
import { ScalarField, TextField } from './fields';
import { axisPickRefusal, baseChoices, baseKey, baseNormal, blockedWords, defaultOriginAxis, distanceExpr, ORIGIN_LETTERS, originAxisFits, plainPlaneReason, readDistance } from './plane-form';
import type { PreviewState } from '../../modelling/modelling-types';

const PREVIEW_DELAY_MS = 150;

/** The next free name: "Plane 1", "Plane 2" and so on. */
function nextPlaneName(doc: ModelDocument): string {
  const taken = new Set(doc.features.map((f) => f.name));
  for (let n = 1; ; n++) {
    if (!taken.has(`Plane ${n}`)) return `Plane ${n}`;
  }
}

/** The plane a dialog edits, if it still exists and is one of the two kinds this dialog makes. */
function planeOf(doc: ModelDocument, id: string): ReferencePlaneFeature | null {
  const f = doc.features.find((x) => x.id === id);
  return f && f.kind === 'referencePlane' && (f.spec.method === 'offset' || f.spec.method === 'angle') ? f : null;
}

export type PlaneMethod = 'offset' | 'angle';
type PickTarget = 'base' | 'axis';

/** The origin axes the angle method can turn about. */
const ORIGIN_AXES = ORIGIN_LETTERS;

/** Why a previewed plane does not build: the plane's own error or block, in plain words, else the first error in the model. */
function reasonOf(p: PreviewState, id: string): string {
  const own = p.features[id];
  if (own?.state === 'error') return plainPlaneReason(own.message);
  if (own?.state === 'blocked') return blockedWords(own.because, p.document);
  return p.error ? p.error.message : 'The plane cannot be built, and the document gives no reason for it.';
}

/** The spec the dialog sends for its current fields. */
function specFor(method: PlaneMethod, base: PlaneRef, distanceExpr: string, axis: AxisRef | null, angleExpr: string): ReferencePlaneSpec {
  if (method === 'offset') return { method: 'offset', base, distance: { expr: distanceExpr } };
  return { method: 'angle', base, axis: axis ?? { kind: 'originAxis', axis: 'X' }, angle: { expr: angleExpr } };
}

/** The origin plane each reference id stands for, for a base picked in the view. */
const ORIGIN_OF: Record<string, OriginPlane> = { 'plane-xy': 'XY', 'plane-xz': 'XZ', 'plane-yz': 'YZ' };

export function PlaneDialog({ state }: { state: PlaneDialogState }) {
  const doc = useStore(modelling.store, (s) => s.document);
  // A plane whose edge or cylinder is no longer in the model: its stored error says so, and the dialog shows it, since
  // re-previewing the unchanged plane produces no new refusal.
  const storedFailure = useStore(modelling.store, (s) => {
    if (state.mode !== 'edit') return null;
    const f = s.features[state.featureId];
    if (!f) return null;
    if (f.state === 'error') return plainPlaneReason(f.message);
    // Blocked by a feature above it (a suppressed or failed one): the same words the feature tree uses.
    if (f.state === 'blocked') return blockedWords(f.because, s.document);
    return null;
  });
  const paramValues = useStore(modelling.store, (s) => s.paramValues);
  const planes = useStore(modelling.store, (s) => s.planes);
  const env = useMemo(() => envFromValues(doc, paramValues), [doc, paramValues]);
  const editing = state.mode === 'edit' ? planeOf(doc, state.featureId) : null;
  const missing = state.mode === 'edit' && editing === null;

  // The plane's id: the edited one, or a new one for this dialog. Chosen once, when the dialog opens.
  const [id] = useState(() => (state.mode === 'edit' ? state.featureId : `pl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`));
  const [name, setName] = useState(() => editing?.name ?? nextPlaneName(doc));
  const [method, setMethod] = useState<PlaneMethod>(() => (editing?.spec.method === 'angle' ? 'angle' : 'offset'));
  const [base, setBase] = useState<PlaneRef>(() => (editing && editing.spec.method !== 'midplane' ? editing.spec.base : { kind: 'origin', plane: 'XY' }));
  const [distance, setDistance] = useState(() => readDistance(editing?.spec.method === 'offset' ? editing.spec.distance.expr : '20 mm'));
  const [axis, setAxis] = useState<AxisRef | null>(() => (editing?.spec.method === 'angle' ? editing.spec.axis as AxisRef : { kind: 'originAxis', axis: defaultOriginAxis(baseNormal(base, modelling.store.getState().planes)) }));
  const [axisLabel, setAxisLabel] = useState<string | null>(null);
  const [angle, setAngle] = useState(() => readDistance(editing?.spec.method === 'angle' ? editing.spec.angle.expr : '45 deg'));
  const [refusal, setRefusal] = useState<string | null>(null);
  // Why the axis cannot be used (a flat face picked, a missing axis). It is shown under the Axis field, not under Angle.
  const [axisRefusal, setAxisRefusal] = useState<string | null>(null);
  const [pickTarget, setPickTarget] = useState<PickTarget | null>(null);
  const [busy, setBusy] = useState(false);
  // The debounced preview is cancelled while OK runs: a preview that starts during OK supersedes OK's own preview.
  const debounce = useRef<number | null>(null);
  const committing = useRef(false);

  // The planes this one can start from: those built before it. Its own position decides for an edited plane.
  const index = state.mode === 'edit' ? doc.features.findIndex((f) => f.id === id) : doc.features.length;
  const builtBefore = doc.features
    .slice(0, index < 0 ? doc.features.length : index)
    .filter((f): f is ReferencePlaneFeature => f.kind === 'referencePlane' && f.spec.method !== 'midplane');
  const choices = baseChoices(builtBefore);
  // The normal of the base, when known: an origin axis must lie in it. Unknown: every axis is offered.
  const baseN = baseNormal(base, planes);
  const faceBody = base.kind === 'face' ? doc.features.find((f) => f.id === base.target)?.name ?? 'a body' : null;

  // The expression of each field, flipped when Flip is on. An angle flip turns the plane the other way about its axis.
  const distanceExprText = distanceExpr(distance.text, distance.flip);
  const angleExprText = distanceExpr(angle.text, angle.flip);
  // The stored message is for the plane as it was opened: once a field changes, it no longer describes the plane.
  const signature = JSON.stringify([method, base, axis, name, distanceExprText, angleExprText]);
  const openedAs = useRef(signature);
  const shownStored = signature === openedAs.current ? storedFailure : null;
  const readyToBuild = method === 'offset' ? distance.text.trim() !== '' : axis !== null && angle.text.trim() !== '';

  const build = (d: ModelDocument): ModelDocument => {
    const nm = name.trim() || 'Plane';
    const spec = specFor(method, base, distanceExprText, axis, angleExprText);
    if (state.mode === 'create') {
      const plane = spec.method === 'angle' ? angledPlaneFeature(id, nm, base, spec.axis as AxisRef, angleExprText) : offsetPlaneFeature(id, nm, base, distanceExprText);
      return addOffsetPlane(d, plane);
    }
    return renameFeature(setReferencePlaneSpec(d, id, spec), id, nm);
  };

  // Every valid change is previewed. The latest one is what OK commits, so OK previews it again first.
  useEffect(() => {
    if (missing || !readyToBuild) {
      if (!missing && method === 'angle' && axis === null) setAxisRefusal('Choose an axis: an origin axis, or an edge or cylinder picked in the view.');
      return;
    }
    const timer = window.setTimeout(() => {
      if (committing.current) return;
      void modelling.preview(state.mode === 'create' ? 'New plane' : 'Edit plane', (d) => build(d)).then((o) => {
        if (o.status === 'refused') setRefusal(o.message);
        else if (o.status === 'shown' && o.preview.status === 'failed') setRefusal(reasonOf(o.preview, id));
        else setRefusal(null);
      });
    }, PREVIEW_DELAY_MS);
    debounce.current = timer;
    return () => window.clearTimeout(timer);
    // The preview depends on the fields only; the build closes over them on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, base, method, axis, distanceExprText, angleExprText, missing, readyToBuild]);

  // Leaving the dialog by any way discards its preview.
  useEffect(() => () => modelling.discardPreview(), []);

  // The plane dialog picks faces: the view moves clear of its box when the part is under it (as the hole dialog does).
  useEffect(() => {
    const frame = requestAnimationFrame(() => clearViewOfDialog('plane-dialog-box'));
    return () => cancelAnimationFrame(frame);
    // Opened once per dialog session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new base. An origin axis that does not lie in it moves to the first one that does. A picked axis is kept; the
  // document then says why it does not fit.
  const changeBase = (next: PlaneRef) => {
    setBase(next);
    setRefusal(null);
    const n = baseNormal(next, modelling.store.getState().planes);
    if (n) setAxis((a) => (a?.kind === 'originAxis' && !originAxisFits(n, a.axis) ? { kind: 'originAxis', axis: defaultOriginAxis(n) } : a));
  };

  // A base or an axis is picked in the view while this waits. A base: an offset or origin plane, or a flat face. An axis: a
  // straight edge or a cylinder's face. The filters are put back when the pick ends.
  useEffect(() => {
    if (pickTarget === null) return;
    const ws = workspaceStore.getState();
    const saved = { ...ws.selectionFilter };
    ws.setSelectionFilter('face', true);
    ws.setSelectionFilter('edge', pickTarget === 'axis');
    ws.setSelectionFilter('vertex', false);
    ws.setSelectionFilter('body', false);
    const off = workspaceStore.subscribe((s, prev) => {
      if (s.selection === prev.selection) return;
      if (pickTarget === 'axis') {
        const hit = s.selection.find((i) => i.kind === 'edge' || i.kind === 'face');
        if (!hit || (hit.kind !== 'edge' && hit.kind !== 'face')) return;
        workspaceStore.getState().clearSelection();
        const topo = modelling.topoRef(hit.bodyId, hit.kind, hit.index);
        if (!topo) {
          setAxisRefusal('That is not in the model yet. Rebuild it, then pick again.');
          return;
        }
        // Only a straight or circular edge, or a cylinder or cone face, gives an axis. Picking goes on after a refusal.
        const why = axisPickRefusal(hit.kind, topo.fingerprint.geom);
        if (why) {
          setAxisRefusal(why);
          return;
        }
        if (hit.kind === 'edge') {
          setAxis({ kind: 'edge', edge: { ...topo, cardinality: 'one' } });
          setAxisLabel(`Edge ${hit.index + 1}`);
        } else {
          setAxis({ kind: 'cylinder', face: topo });
          setAxisLabel(`Face ${hit.index + 1}`);
        }
        setAxisRefusal(null);
        setRefusal(null);
        setPickTarget(null);
        return;
      }
      // An offset plane or an origin plane in the view is the base, as is a flat face. Nearest first, as in the view.
      const plane = s.selection.find((i) => i.kind === 'offsetPlane' || i.kind === 'reference');
      if (plane) {
        workspaceStore.getState().clearSelection();
        if (plane.kind === 'offsetPlane') {
          if (editing && plane.featureId === editing.id) {
            setRefusal('A plane cannot be measured from itself. Pick another plane or face.');
            return;
          }
          changeBase({ kind: 'referencePlane', featureId: plane.featureId });
        } else {
          const origin = ORIGIN_OF[plane.id];
          if (!origin) {
            setRefusal('That cannot be a base plane. Pick a plane or a flat face.');
            return;
          }
          changeBase({ kind: 'origin', plane: origin });
        }
        setRefusal(null);
        setPickTarget(null);
        return;
      }
      const face = s.selection.find((i) => i.kind === 'face');
      if (!face || face.kind !== 'face') return;
      const offer = modelling.sketchOnFace(face.bodyId, face.index);
      workspaceStore.getState().clearSelection();
      if (!offer.ok) {
        setRefusal(offer.reason);
        return;
      }
      changeBase(offer.plane);
      setRefusal(null);
      setPickTarget(null);
    });
    return () => {
      off();
      for (const kind of ['face', 'edge', 'vertex', 'body'] as const) workspaceStore.getState().setSelectionFilter(kind, saved[kind]);
    };
  }, [pickTarget, editing]);

  const ok = async () => {
    if (missing || busy) return;
    if (method === 'offset' && distance.text.trim() === '') {
      setRefusal('Enter a distance: a length such as 20 mm, a parameter name, or a formula.');
      return;
    }
    if (method === 'angle' && axis === null) {
      setAxisRefusal('Choose an axis: an origin axis, or an edge or cylinder picked in the view.');
      return;
    }
    if (method === 'angle' && angle.text.trim() === '') {
      setRefusal('Enter an angle: a number of degrees such as 45 deg, a parameter name, or a formula.');
      return;
    }
    // Stop the pending debounced preview; from here OK owns the preview until it commits or fails.
    committing.current = true;
    if (debounce.current !== null) window.clearTimeout(debounce.current);
    setBusy(true);
    const out = await modelling.preview(state.mode === 'create' ? 'New plane' : 'Edit plane', (d) => build(d));
    if (out.status === 'superseded') return fail('The preview was replaced before it was applied. Press OK again.');
    if (out.status === 'refused') return fail(out.message);
    if (out.status === 'shown' && out.preview.status === 'failed') return fail(reasonOf(out.preview, id));
    if (out.status === 'unchanged') return done(null);
    const res = await modelling.commitPreview();
    if (!res.ok) return fail(res.message);
    done(id);
  };
  const fail = (message: string) => {
    committing.current = false;
    setBusy(false);
    setRefusal(message);
  };
  const done = (featureId: string | null) => {
    setBusy(false);
    keepViewOfDialog();
    closePlaneDialog();
    if (featureId) workspaceStore.getState().setFeatureSelection(featureId);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ok();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePlaneDialog();
    }
  };
  const flipped = method === 'offset' ? distance.flip : angle.flip;
  const toggleFlip = () => (method === 'offset' ? setDistance((d) => ({ ...d, flip: !d.flip })) : setAngle((a) => ({ ...a, flip: !a.flip })));
  const axisValue = axis === null ? '' : axis.kind === 'originAxis' ? `origin:${axis.axis}` : 'picked';

  const title = name.trim() || 'Plane';
  if (missing) {
    return (
      <div className="feature-dialog" data-testid="plane-dialog" role="alertdialog" aria-label="Plane">
        <p className="dialog-error" role="alert">This plane no longer exists. Close this and select another one.</p>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={() => closePlaneDialog()}>
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="feature-dialog" aria-label={state.mode === 'create' ? 'New plane' : 'Edit plane'} data-testid="plane-dialog" onSubmit={onSubmit} onKeyDown={onKeyDown}>
      <header className="dialog-head">
        <span className="dialog-kind" title={state.mode === 'create' ? 'New plane' : 'Edit plane'}>
          <Icon name="plane" size={14} />
          <span className="sr-only">{state.mode === 'create' ? 'New' : 'Edit'} plane</span>
        </span>
        <h2 className="dialog-title" title={title}>
          {title}
        </h2>
        <div className="dialog-actions">
          <ToolButton label="Cancel" shortcut="Esc" onActivate={() => closePlaneDialog()} testId="plane-cancel" className="dialog-cross">
            <Icon name="close" size={14} />
          </ToolButton>
          <ToolButton label="OK" onActivate={() => void ok()} disabled={busy} testId="plane-ok" className="dialog-tick">
            <Icon name="check" size={15} />
          </ToolButton>
        </div>
      </header>

      <TextField label="Name" testId="plane-name" value={name} onChange={setName} />

      <div className="plane-methods" role="group" aria-label="Method">
        <button type="button" className="btn" aria-pressed={method === 'offset'} data-testid="plane-method-offset" onClick={() => setMethod('offset')}>
          Offset
        </button>
        <button type="button" className="btn" aria-pressed={method === 'angle'} data-testid="plane-method-angle" onClick={() => setMethod('angle')}>
          Angle
        </button>
      </div>

      <div className="dialog-field">
        <label htmlFor="plane-base" className="dialog-label">
          From
        </label>
        <select
          id="plane-base"
          className="dialog-input"
          data-testid="plane-base"
          value={baseKey(base) ?? 'face'}
          onChange={(e) => {
            const choice = choices.find((c) => c.key === e.target.value);
            if (choice) {
              changeBase(choice.plane);
              setRefusal(null);
            }
          }}
        >
          {choices.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
          {faceBody !== null ? <option value="face">Flat face of {faceBody}</option> : null}
        </select>
        <button type="button" className="btn plane-pick" aria-pressed={pickTarget === 'base'} data-testid="plane-pick-face" onClick={() => setPickTarget((p) => (p === 'base' ? null : 'base'))}>
          {pickTarget === 'base' ? 'Stop picking' : 'Pick a plane or face in the view'}
        </button>
        {pickTarget === 'base' ? <p className="field-note">Click a flat face of a body, or a plane, in the view. Escape stops picking.</p> : null}
      </div>

      {method === 'offset' ? (
        <>
          <ScalarField label="Distance" testId="plane-distance" text={distance.text} dim={LENGTH} env={env} error={refusal ?? shownStored ?? undefined} onChange={(v) => setDistance((d) => ({ ...d, text: v }))} />
        </>
      ) : (
        <>
          <div className={`dialog-field ${axisRefusal ? 'has-error' : ''}`}>
            <label htmlFor="plane-axis" className="dialog-label">
              Axis
            </label>
            <select
              id="plane-axis"
              className="dialog-input"
              data-testid="plane-axis"
              aria-invalid={axisRefusal ? true : undefined}
              aria-describedby={axisRefusal ? 'plane-axis-error' : undefined}
              value={axisValue}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('origin:')) {
                  const letter = v.slice(7) as (typeof ORIGIN_AXES)[number];
                  setAxis({ kind: 'originAxis', axis: letter });
                  setAxisLabel(null);
                  setAxisRefusal(null);
                  setRefusal(null);
                }
              }}
            >
              {axis === null || axis.kind === 'originAxis' ? null : <option value="picked">{axisLabel ?? 'Picked axis'}</option>}
              {ORIGIN_AXES.map((a) => {
                const fits = originAxisFits(baseN, a);
                return (
                  <option key={a} value={`origin:${a}`} disabled={!fits}>
                    {fits ? `Origin ${a} axis` : `Origin ${a} axis (not in this base)`}
                  </option>
                );
              })}
            </select>
            <button type="button" className="btn plane-pick" aria-pressed={pickTarget === 'axis'} data-testid="plane-pick-axis" onClick={() => setPickTarget((p) => (p === 'axis' ? null : 'axis'))}>
              {pickTarget === 'axis' ? 'Stop picking' : 'Pick an edge or cylinder in the view'}
            </button>
            {pickTarget === 'axis' ? <p className="field-note">Click a straight edge, a circular edge, or a cylinder or cone face, in the view. Escape stops picking.</p> : null}
            {axisRefusal ? (
              <p className="field-error" id="plane-axis-error" role="alert" data-testid="plane-axis-error">
                {axisRefusal}
              </p>
            ) : null}
          </div>
          <ScalarField label="Angle" testId="plane-angle" text={angle.text} dim={ANGLE} env={env} error={refusal ?? shownStored ?? undefined} onChange={(v) => setAngle((a) => ({ ...a, text: v }))} />
        </>
      )}

      <label className="check-row" data-testid="plane-flip-row">
        <input type="checkbox" data-testid="plane-flip" checked={flipped} onChange={toggleFlip} />
        <span>Flip to the other side</span>
      </label>
      {method === 'offset' ? (
        <p className="field-note">The distance is measured along the base plane&apos;s normal. A negative distance, or a flip, puts the plane on the other side.</p>
      ) : (
        <p className="field-note">The plane turns about the axis, which must lie parallel to the base. A negative angle, or a flip, turns it the other way.</p>
      )}
    </form>
  );
}

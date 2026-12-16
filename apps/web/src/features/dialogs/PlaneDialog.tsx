// The offset-plane dialog (P5-01). A plane lies at a distance from its base: an origin plane, an offset plane built
// before it, or a flat face picked in the view. The distance takes a length, a parameter name or a formula, and Flip puts
// the plane on the other side. Each valid change is previewed in the viewport; OK commits it, Cancel and Escape leave
// no trace. The document decides what is valid: its refusal is shown beside the field.

import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { LENGTH, addOffsetPlane, offsetPlaneFeature, renameFeature, setOffsetPlane, type ModelDocument, type PlaneRef, type ReferencePlaneFeature } from '@cad/document';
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
import { baseChoices, baseKey, distanceExpr, readDistance } from './plane-form';

const PREVIEW_DELAY_MS = 150;

/** The next free name: "Plane 1", "Plane 2" and so on. */
function nextPlaneName(doc: ModelDocument): string {
  const taken = new Set(doc.features.map((f) => f.name));
  for (let n = 1; ; n++) {
    if (!taken.has(`Plane ${n}`)) return `Plane ${n}`;
  }
}

/** The offset plane a dialog edits, if it still exists. */
function offsetPlaneOf(doc: ModelDocument, id: string): ReferencePlaneFeature | null {
  const f = doc.features.find((x) => x.id === id);
  return f && f.kind === 'referencePlane' && f.spec.method === 'offset' ? f : null;
}

/** The origin plane each reference id stands for, for a base picked in the view. */
const ORIGIN_OF: Record<string, OriginPlane> = { 'plane-xy': 'XY', 'plane-xz': 'XZ', 'plane-yz': 'YZ' };

export function PlaneDialog({ state }: { state: PlaneDialogState }) {
  const doc = useStore(modelling.store, (s) => s.document);
  const paramValues = useStore(modelling.store, (s) => s.paramValues);
  const env = useMemo(() => envFromValues(doc, paramValues), [doc, paramValues]);
  const editing = state.mode === 'edit' ? offsetPlaneOf(doc, state.featureId) : null;
  const missing = state.mode === 'edit' && editing === null;

  // The plane's id: the edited one, or a new one for this dialog. Chosen once, when the dialog opens.
  const [id] = useState(() => (state.mode === 'edit' ? state.featureId : `pl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`));
  const [name, setName] = useState(() => editing?.name ?? nextPlaneName(doc));
  const [base, setBase] = useState<PlaneRef>(() => (editing && editing.spec.method === 'offset' ? editing.spec.base : { kind: 'origin', plane: 'XY' }));
  const [distance, setDistance] = useState(() => readDistance(editing && editing.spec.method === 'offset' ? editing.spec.distance.expr : '20 mm'));
  const [refusal, setRefusal] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  // The planes this one can start from: those built before it. Its own position decides for an edited plane.
  const index = state.mode === 'edit' ? doc.features.findIndex((f) => f.id === id) : doc.features.length;
  const builtBefore = doc.features
    .slice(0, index < 0 ? doc.features.length : index)
    .filter((f): f is ReferencePlaneFeature => f.kind === 'referencePlane' && f.spec.method === 'offset');
  const choices = baseChoices(builtBefore);
  const faceBody = base.kind === 'face' ? doc.features.find((f) => f.id === base.target)?.name ?? 'a body' : null;

  const build = (d: ModelDocument, expr: string): ModelDocument => {
    const nm = name.trim() || 'Plane';
    if (state.mode === 'create') return addOffsetPlane(d, offsetPlaneFeature(id, nm, base, expr));
    return renameFeature(setOffsetPlane(d, id, base, expr), id, nm);
  };

  // Every valid change is previewed. The latest one is what OK commits, so OK previews it again first.
  const expr = distanceExpr(distance.text, distance.flip);
  useEffect(() => {
    if (missing || distance.text.trim() === '') return;
    const timer = window.setTimeout(() => {
      void modelling.preview(state.mode === 'create' ? 'New plane' : 'Edit plane', (d) => build(d, expr)).then((o) => {
        if (o.status === 'refused') setRefusal(o.message);
        else if (o.status === 'shown' && o.preview.status === 'failed') setRefusal(o.preview.error?.message ?? 'The plane cannot be built.');
        else setRefusal(null);
      });
    }, PREVIEW_DELAY_MS);
    return () => window.clearTimeout(timer);
    // The preview depends on the fields only; the build closes over them on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, base, expr, missing]);

  // Leaving the dialog by any way discards its preview.
  useEffect(() => () => modelling.discardPreview(), []);

  // The plane dialog picks faces: the view moves clear of its box when the part is under it (as the hole dialog does).
  useEffect(() => {
    const frame = requestAnimationFrame(() => clearViewOfDialog('plane-dialog-box'));
    return () => cancelAnimationFrame(frame);
    // Opened once per dialog session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A flat face is picked in the view: only faces are picked while this waits, and the first face that can take a plane
  // becomes the base. The filters are put back when the pick ends.
  useEffect(() => {
    if (!picking) return;
    const ws = workspaceStore.getState();
    const saved = { ...ws.selectionFilter };
    ws.setSelectionFilter('face', true);
    ws.setSelectionFilter('edge', false);
    ws.setSelectionFilter('vertex', false);
    ws.setSelectionFilter('body', false);
    const off = workspaceStore.subscribe((s, prev) => {
      if (s.selection === prev.selection) return;
      // An offset plane or an origin plane in the view is the base, as is a flat face. Nearest first, as in the view.
      const plane = s.selection.find((i) => i.kind === 'offsetPlane' || i.kind === 'reference');
      if (plane) {
        workspaceStore.getState().clearSelection();
        if (plane.kind === 'offsetPlane') {
          if (editing && plane.featureId === editing.id) {
            setRefusal('A plane cannot be measured from itself. Pick another plane or face.');
            return;
          }
          setBase({ kind: 'referencePlane', featureId: plane.featureId });
        } else {
          const origin = ORIGIN_OF[plane.id];
          if (!origin) {
            setRefusal('That cannot be a base plane. Pick a plane or a flat face.');
            return;
          }
          setBase({ kind: 'origin', plane: origin });
        }
        setRefusal(null);
        setPicking(false);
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
      setBase(offer.plane);
      setRefusal(null);
      setPicking(false);
    });
    return () => {
      off();
      for (const kind of ['face', 'edge', 'vertex', 'body'] as const) workspaceStore.getState().setSelectionFilter(kind, saved[kind]);
    };
  }, [picking, editing]);

  const ok = async () => {
    if (missing || busy) return;
    if (distance.text.trim() === '') {
      setRefusal('Enter a distance: a length such as 20 mm, a parameter name, or a formula.');
      return;
    }
    setBusy(true);
    const out = await modelling.preview(state.mode === 'create' ? 'New plane' : 'Edit plane', (d) => build(d, expr));
    if (out.status === 'refused') return fail(out.message);
    if (out.status === 'shown' && out.preview.status === 'failed') return fail(out.preview.error?.message ?? 'The plane cannot be built.');
    if (out.status === 'unchanged') return done(null);
    const res = await modelling.commitPreview();
    if (!res.ok) return fail(res.message);
    done(id);
  };
  const fail = (message: string) => {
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
              setBase(choice.plane);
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
        <button type="button" className="btn plane-pick" aria-pressed={picking} data-testid="plane-pick-face" onClick={() => setPicking((p) => !p)}>
          {picking ? 'Stop picking' : 'Pick a plane or face in the view'}
        </button>
        {picking ? <p className="field-note">Click a flat face of a body, or a plane, in the view. Escape stops picking.</p> : null}
      </div>

      <ScalarField label="Distance" testId="plane-distance" text={distance.text} dim={LENGTH} env={env} error={refusal ?? undefined} onChange={(v) => setDistance((d) => ({ ...d, text: v }))} />

      <label className="check-row" data-testid="plane-flip-row">
        <input type="checkbox" data-testid="plane-flip" checked={distance.flip} onChange={() => setDistance((d) => ({ ...d, flip: !d.flip }))} />
        <span>Flip to the other side</span>
      </label>
      <p className="field-note">The distance is measured along the base plane&apos;s normal. A negative distance, or a flip, puts the plane on the other side.</p>
    </form>
  );
}

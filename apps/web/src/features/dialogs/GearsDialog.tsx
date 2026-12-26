// The Gears dialog: gears, a rack, a belt drive or a worm drive, as lines of the program that turn together from the start (ADR-030).
// A click on a shaft, a hole or a face says where the first one goes. It is one undo step.

import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { ANGLE, LENGTH, type GearKind } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { envFromValues, positiveLength, type BuildContext } from '../../modelling/feature-forms';
import { acrossOf, GEAR_KINDS, isRod, NEW_GEARS, planGears, spotOf, usualFor, wheelsFor, type AxisLetter, type GearDraft, type GearField } from '../../modelling/gear-forms';
import { seatOfPick, wallOfPick } from '../../modelling/standard-part-forms';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';
import { bodyCatalog } from '../../viewport/body-catalog';
import { runViewportCommand } from '../../viewport/viewport-registry';
import { closeJointDialog, setDialogPickKind } from './dialog-session';
import { clearViewOfDialog, keepViewOfDialog } from './dialog-view';
import { FieldShell, ScalarField, TextField } from './fields';

export function GearsDialog() {
  const doc = useStore(modelling.store, (s) => s.document);
  const paramValues = useStore(modelling.store, (s) => s.paramValues);
  const picks = useWorkspace((s) => s.dialogPicks);
  const source = modelling.programSource();
  const [draft, setDraft] = useState<GearDraft>(NEW_GEARS);
  const [otherEnd, setOtherEnd] = useState(false);
  const [ready, setReady] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (patch: Partial<GearDraft>): void => {
    setRefusal(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  useEffect(() => {
    let gone = false;
    void modelling.beginInput(null).then((r) => {
      if (gone) return;
      if (!r.ok) return setRefusal(r.message);
      setDialogPickKind('face');
      setReady(true);
    });
    const frame = requestAnimationFrame(() => clearViewOfDialog());
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
    };
  }, []);

  const env = useMemo(() => envFromValues(doc, paramValues), [doc, paramValues]);
  const plan = useMemo(() => planGears(draft, source, env), [draft, source, env]);
  const wheels = useMemo(() => wheelsFor(source, draft.kind), [source, draft.kind]);
  const errors: Partial<Record<GearField, string>> = attempted ? plan.errors : {};
  const kind = GEAR_KINDS.find((k) => k.id === draft.kind)!;
  const fresh = draft.runsWith === '';
  const length = positiveLength(draft.kind === 'worm' ? draft.long : draft.thick, env);
  const long = length.ok ? length.value : 0;

  // The last round face and the last flat one count: the line it turns about, and the height.
  const spot = useMemo(() => {
    const ctx: BuildContext = { doc, featureId: '', env, refOf: (p, k) => modelling.inputTopoRef(p.bodyId, k, p.key) };
    const read = picks.map((p) => {
      const mesh = bodyCatalog.getState().bodies[p.bodyId];
      const seat = seatOfPick(p, ctx, mesh);
      const face = mesh?.faces[p.index];
      return { p, round: seat && mesh && face ? { ...seat, rod: isRod(seat, mesh, face.firstTriangle, face.triangleCount) } : undefined, flat: wallOfPick(p, ctx, mesh) ?? undefined };
    });
    const [round, flat] = [read.findLast((x) => x.round), read.findLast((x) => x.flat)];
    return { used: picks.filter((p) => p === round?.p || p === flat?.p), at: spotOf(round?.round, flat?.flat, long, otherEnd), missed: read.some((x) => !x.round && !x.flat) };
  }, [picks, doc, env, long, otherEnd]);
  const seen = JSON.stringify(spot.at);
  useEffect(() => {
    if (spot.at) update(spot.at);
    // What was typed stays until another face is clicked.
  }, [seen]);
  useEffect(() => {
    if (spot.used.length < picks.length) workspaceStore.getState().setDialogPicks(spot.used);
    if (spot.missed) setRefusal('Click a round face or a flat one that runs along X, Y or Z.');
  }, [spot, picks]);

  const ok = async (): Promise<void> => {
    setAttempted(true);
    if (!plan.next || plan.refusal || !ready || busy) return;
    setBusy(true);
    const r = await modelling.applyProgram(plan.next, `Add ${kind.label.toLowerCase()}`, 'user');
    setBusy(false);
    if (!r.ok) return setRefusal(r.message ?? 'The gears were refused.');
    keepViewOfDialog();
    closeJointDialog();
    // The second wheel can be far from what was in view.
    runViewportCommand({ type: 'fit' });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeJointDialog();
  };

  const nameOf = (id: string): string => doc.bodies.find((b) => b.id === id)?.name ?? id;
  const size = (label: string, field: 'module' | 'thick' | 'long' | 'bore1' | 'bore2' | 'start') => (
    <ScalarField label={label} testId={`field-gear-${field}`} text={draft[field]} dim={LENGTH} env={env} error={errors[field]} onChange={(v) => update({ [field]: v })} />
  );
  const [a, b] = acrossOf(draft.axis);
  const problem = refusal ?? plan.refusal;
  return (
    <form className="feature-dialog" aria-label="Gears and belts" data-testid="gears-dialog" onKeyDown={onKeyDown} onSubmit={(e: FormEvent) => { e.preventDefault(); void ok(); }}>
      <header className="dialog-head">
        <span className="dialog-kind"><Icon name="gears" size={14} /></span>
        <h2 className="dialog-title">Gears and belts</h2>
        <div className="dialog-actions">
          <ToolButton label="Cancel" shortcut="Esc" onActivate={closeJointDialog} testId="dialog-cancel" className="dialog-cross"><Icon name="close" size={14} /></ToolButton>
          <ToolButton label="OK" onActivate={() => void ok()} disabled={busy} testId="dialog-ok" className="dialog-tick"><Icon name="check" size={15} /></ToolButton>
        </div>
      </header>
      <div className="dialog-fields">
        {problem ? <p className="dialog-error" role="alert" data-testid="gears-error">{problem}</p> : null}
        <FieldShell id="gear-kind" label="What to make">
          <select id="gear-kind" className="dialog-input" value={draft.kind} data-testid="field-gear-kind" onChange={(e) => { const next = e.target.value as GearKind; update({ kind: next, runsWith: '', ...usualFor(next) }); }}>
            {GEAR_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </FieldShell>
        <p className="field-hint">{kind.says}</p>
        {wheels.length > 0 ? (
          <FieldShell id="gear-with" label={kind.one} error={errors.runsWith}>
            <select id="gear-with" className="dialog-input" value={draft.runsWith} data-testid="field-gear-with" onChange={(e) => update({ runsWith: e.target.value })}>
              <option value="">A new one</option>
              {wheels.map((w) => <option key={w.ref} value={w.ref}>{`${nameOf(w.body)}, which is there`}</option>)}
            </select>
          </FieldShell>
        ) : null}
        {fresh ? (
          <fieldset className="dialog-fieldset">
            <legend>{kind.one}</legend>
            <p className="field-hint">{picks.length === 0 ? 'Click the shaft or the hole it turns on, or a flat face, or type the place.' : 'Click a flat face too to set the height.'}</p>
            <div className="dialog-row">
              {draft.kind === 'worm' ? size('Length', 'long') : <TextField label="Teeth" testId="field-gear-teeth1" value={draft.teeth1} onChange={(teeth1) => update({ teeth1 })} error={errors.teeth1} />}
              {size('Bore', 'bore1')}
            </div>
            <FieldShell id="gear-axis" label="Turns about">
              <select id="gear-axis" className="dialog-input" value={draft.axis} data-testid="field-gear-axis" onChange={(e) => update({ axis: e.target.value as AxisLetter })}>
                {(['X', 'Y', 'Z'] as const).map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </FieldShell>
            <div className="dialog-row">
              <ScalarField label={a} testId="field-gear-at0" text={draft.at[0]} dim={LENGTH} env={env} error={errors.at0} onChange={(v) => update({ at: [v, draft.at[1]] })} />
              <ScalarField label={b} testId="field-gear-at1" text={draft.at[1]} dim={LENGTH} env={env} error={errors.at1} onChange={(v) => update({ at: [draft.at[0], v] })} />
            </div>
            {size(`Begins at ${draft.axis}`, 'start')}
            {spot.at ? (
              <label className="check-row">
                <input type="checkbox" checked={otherEnd} data-testid="field-gear-other-end" onChange={(e) => setOtherEnd(e.target.checked)} />
                On the other side
              </label>
            ) : null}
          </fieldset>
        ) : null}
        <fieldset className="dialog-fieldset">
          <legend>{kind.two}</legend>
          <div className="dialog-row">
            <TextField label="Teeth" testId="field-gear-teeth2" value={draft.teeth2} onChange={(teeth2) => update({ teeth2 })} error={errors.teeth2} />
            {draft.kind === 'rack' ? null : size('Bore', 'bore2')}
          </div>
          {draft.kind === 'belt' ? <ScalarField label="Belt length" testId="field-gear-belt" text={draft.belt || (plan.belt ?? '')} dim={LENGTH} env={env} error={errors.belt} onChange={(belt) => update({ belt })} /> : null}
          {draft.kind === 'worm' || draft.kind === 'planets' ? null : (
            <>
              <ScalarField label="Which way it lies" testId="field-gear-toward" text={draft.toward} dim={ANGLE} env={env} error={errors.toward} onChange={(toward) => update({ toward })} />
              {fresh ? <p className="field-note">{`0 deg is towards ${a}, 90 deg towards ${b}, -90 deg towards -${b}.`}</p> : null}
            </>
          )}
        </fieldset>
        {fresh ? (
          <div className="dialog-row">
            {draft.kind === 'belt' ? null : size('Tooth size', 'module')}
            {size('Thickness', 'thick')}
          </div>
        ) : null}
        {plan.facts.length > 0 ? <p className="field-note" data-testid="gear-facts">{plan.facts.join(' ')}</p> : null}
        {draft.kind === 'belt' ? <p className="field-note">See that a shop has a closed belt of this length before you print.</p> : null}
      </div>
    </form>
  );
}

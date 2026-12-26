// The Joint dialog: how one part moves on another. It writes one line of the program (ADR-022), as one undo step. A joint has no shape,
// so there is nothing to preview: after OK the bar at the foot of the view moves the part.

import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { ANGLE, LENGTH, jointLines, parseProgram, withJoint, withoutJoint, type JointKind } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { envFromValues } from '../../modelling/feature-forms';
import { JOINT_KINDS, NEW_JOINT, buildJoint, draftFromJoint, jointName, kindOf, rangeFor, readClicks, type JointDraft, type WorldWay } from '../../modelling/joint-forms';
import { useWorkspace, workspaceStore, type JointDialogState } from '../../state/workspace-store';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';
import { closeJointDialog, openJointDialog, setDialogPickKind } from './dialog-session';
import { clearViewOfDialog, keepViewOfDialog } from './dialog-view';
import { FieldShell, ScalarField, TextField } from './fields';

const WAYS: readonly WorldWay[] = ['X', '-X', 'Y', '-Y', 'Z', '-Z'];

export function JointDialog({ state }: { state: JointDialogState }) {
  const doc = useStore(modelling.store, (s) => s.document);
  const paramValues = useStore(modelling.store, (s) => s.paramValues);
  const picks = useWorkspace((s) => s.dialogPicks);
  const source = modelling.programSource();
  const lines = useMemo(() => jointLines(source), [source]);
  const [draft, setDraft] = useState<JointDraft>(() => {
    const line = state.id === null ? undefined : lines.find((l) => l.id === state.id);
    return line ? draftFromJoint(line) : NEW_JOINT;
  });
  const [ready, setReady] = useState(false);
  const [byEdge, setByEdge] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (patch: Partial<JointDraft>): void => {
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
  const taken = useMemo(() => new Set(parseProgram(source).statements.flatMap((s) => (s.name && s.name.name !== state.id ? [s.name.name] : []))), [source, state.id]);
  const clicked = readClicks(draft, picks, (p, kind) => modelling.inputTopoRef(p.bodyId, kind, p.key));
  const result = buildJoint(draft, clicked, doc, env, taken);
  const errors = result.ok || !attempted ? {} : result.errors;
  const kind = kindOf(draft.kind);
  const moves = draft.kind === 'hinge' || draft.kind === 'slider';

  useEffect(() => {
    if (clicked.used.length < picks.length) workspaceStore.getState().setDialogPicks(clicked.used);
    // The first click settles which part moves, and a click on another part what holds it.
    if (clicked.body !== draft.body || clicked.other !== draft.other) update({ body: clicked.body, other: clicked.other });
    if (byEdge && picks.some((p) => p.kind === 'edge')) {
      setByEdge(false);
      setDialogPickKind('face');
      update({ way: '' });
    }
  });

  const save = async (next: string, label: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    const r = await modelling.applyProgram(next, label, 'user');
    setBusy(false);
    if (r.ok) return true;
    setRefusal(('diagnostics' in r && r.diagnostics?.find((d) => d.severity === 'error')?.hint ? `${r.message}. ${r.diagnostics.find((d) => d.severity === 'error')!.hint}` : r.message) ?? 'The joint was refused.');
    return false;
  };
  const ok = async (): Promise<void> => {
    setAttempted(true);
    if (!result.ok || !ready) return;
    // What this window makes of the joint as it is, so that only what was changed here is changed in its line.
    const old = lines.find((l) => l.id === state.id);
    const oldDraft = old && draftFromJoint(old);
    const was = oldDraft && buildJoint(oldDraft, readClicks(oldDraft, [], () => undefined), doc, env, taken);
    if (!(await save(withJoint(source, result.line, state.id ?? undefined, was?.ok ? was.line : undefined), state.id === null ? 'Add a joint' : 'Change a joint'))) return;
    keepViewOfDialog();
    closeJointDialog();
    const lost = modelling.getState().mechanism.lost.find((l) => l.id === result.line.id);
    if (lost) workspaceStore.getState().showNotice(`The joint does not move yet: ${lost.why}.`);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeJointDialog();
  };

  const nameOf = (id: string): string => doc.bodies.find((b) => b.id === id)?.name ?? id;
  const axisText = clicked.axis ? (typeof clicked.axis === 'string' ? `The way the clicked face looks (${clicked.axis})` : clicked.axis.kind === 'edge' ? 'The edge you clicked' : 'The round face you clicked') : draft.kept ? `As written: ${draft.kept}` : 'From a click in the view';
  const part = (label: string, value: string, field: 'body' | 'other', id: string, error?: string) => (
    <FieldShell id={id} label={label} error={error}>
      <select id={id} className="dialog-input" value={value} data-testid={`field-${id}`} onChange={(e) => {
        // A part that is chosen here takes the place of the one that was clicked.
        workspaceStore.getState().setDialogPicks(field === 'other' ? picks.filter((p) => p.kind === 'edge' || p.bodyId === draft.body) : picks);
        update({ [field]: e.target.value });
      }}>
        <option value="">{field === 'other' && moves ? 'Nothing: it stands still' : 'Click it, or choose it here'}</option>
        {doc.bodies.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </FieldShell>
  );

  return (
    <form className="feature-dialog" aria-label={state.id === null ? 'New joint' : 'Change joint'} data-testid="joint-dialog" onKeyDown={onKeyDown} onSubmit={(e: FormEvent) => { e.preventDefault(); void ok(); }}>
      <header className="dialog-head">
        <span className="dialog-kind"><Icon name="joint" size={14} /></span>
        <h2 className="dialog-title">{state.id === null ? 'New joint' : state.id}</h2>
        <div className="dialog-actions">
          <ToolButton label="Cancel" shortcut="Esc" onActivate={closeJointDialog} testId="dialog-cancel" className="dialog-cross"><Icon name="close" size={14} /></ToolButton>
          <ToolButton label="OK" onActivate={() => void ok()} disabled={busy} testId="dialog-ok" className="dialog-tick"><Icon name="check" size={15} /></ToolButton>
        </div>
      </header>
      <div className="dialog-fields">
        {refusal ? <p className="dialog-error" role="alert" data-testid="joint-error">{refusal}</p> : null}
        <FieldShell id="joint-kind" label="How it moves">
          <select id="joint-kind" className="dialog-input" value={draft.kind} data-testid="field-joint-kind" onChange={(e) => {
            const next = e.target.value as JointKind;
            update({ kind: next, ...rangeFor(next), ...(next === 'slider' && draft.way === '' && draft.kept ? { kept: undefined } : {}) } as Partial<JointDraft>);
          }}>
            {JOINT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </FieldShell>
        <p className="field-hint">{kind.says} {clicked.body === '' ? (draft.kind === 'hinge' ? 'Click the hole or the rod it turns about, on the part that turns. Then click the part that holds it.' : 'Click the part, then the other one.') : null}</p>
        {part(kind.moves, clicked.body, 'body', 'joint-body', errors.target)}
        {part(kind.other, clicked.other, 'other', 'joint-other', errors.faces)}
        {moves ? (
          <FieldShell id="joint-way" label={draft.kind === 'hinge' ? 'Turns about' : 'Slides along'} error={errors.axis}>
            <select id="joint-way" className="dialog-input" value={draft.way} data-testid="field-joint-way" onChange={(e) => update({ way: e.target.value as WorldWay | '' })}>
              <option value="">{axisText}</option>
              {WAYS.map((w) => <option key={w} value={w}>{w}</option>)}
            </select>
            <button type="button" className="btn plane-pick" aria-pressed={byEdge} data-testid="joint-edge" onClick={() => { setDialogPickKind(byEdge ? 'face' : 'edge'); setByEdge(!byEdge); }}>
              {byEdge ? 'Now click the edge' : 'Use an edge'}
            </button>
          </FieldShell>
        ) : null}
        {draft.kind === 'hinge' && draft.way !== '' ? (
          <fieldset className="dialog-fieldset">
            <legend>A place on that line</legend>
            {(['X', 'Y', 'Z'] as const).map((l, i) => (
              <ScalarField key={l} label={l} testId={`field-joint-at-${l}`} text={draft.at[i]!} dim={LENGTH} env={env} error={i === 0 ? errors.offset : undefined} onChange={(v) => update({ at: draft.at.map((x, n) => (n === i ? v : x)) as unknown as JointDraft['at'] })} />
            ))}
          </fieldset>
        ) : null}
        {draft.kind === 'hinge' ? (
          <label className="check-row">
            <input type="checkbox" checked={draft.round} data-testid="field-joint-round" onChange={(e) => update({ round: e.target.checked })} />
            All the way round
          </label>
        ) : null}
        {draft.kind === 'slider' || (draft.kind === 'hinge' && !draft.round) ? (
          <>
            <ScalarField label="From" testId="field-joint-from" text={draft.from} dim={draft.kind === 'hinge' ? ANGLE : LENGTH} env={env} error={errors.distance2} onChange={(from) => update({ from })} />
            <ScalarField label="To" testId="field-joint-to" text={draft.to} dim={draft.kind === 'hinge' ? ANGLE : LENGTH} env={env} error={errors.distance} onChange={(to) => update({ to })} />
            <p className="field-note">0 is where the part is now.</p>
          </>
        ) : null}
        <TextField label="Name" testId="joint-name" value={draft.name || (clicked.body ? jointName(doc, { kind: draft.kind, body: clicked.body }, taken) : '')} onChange={(name) => update({ name })} error={errors.name} />
        {state.id === null && lines.length > 0 ? (
          <fieldset className="dialog-fieldset">
            <legend>Joints in this model</legend>
            <ul className="pick-list" data-testid="joint-list">
              {lines.map((l) => (
                <li key={l.id} className="pick-item">
                  <span title={`${kindOf(l.kind).label}: ${nameOf(l.body)}${l.other ? `, ${nameOf(l.other)}` : ''}`}>{l.id.replaceAll('_', ' ')}</span>
                  <span className="pick-actions">
                    <button type="button" className="link-button" data-testid={`joint-change-${l.id}`} onClick={() => openJointDialog(l.id)}>Change</button>
                    <button type="button" className="icon-button" aria-label={`Remove ${l.id}`} data-testid={`joint-remove-${l.id}`} onClick={() => void save(withoutJoint(source, l.id), 'Remove a joint')}><Icon name="close" size={12} /></button>
                  </span>
                </li>
              ))}
            </ul>
          </fieldset>
        ) : null}
      </div>
    </form>
  );
}

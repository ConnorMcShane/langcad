// The fields of a pattern and of a mirror dialog (P4-02). Both choose what to repeat (features ticked in the list, or the
// faces picked in the view, or the whole body), and the body the copies go on. A pattern adds its axis (an origin axis, or a
// straight edge or a round face picked in the view) and its count and spacing or angle. A mirror adds its plane (an origin
// plane, a flat face picked in the view, or a reference plane) and whether the result joins the body. The dialog owns the
// picks; these components only show them and ask for changes.

import { ANGLE, DIMENSIONLESS, LENGTH, type Env, type Id, type ModelDocument } from '@cad/document';
import { type AxisPick, type MirrorDraft, type PatternDraft, type PatternMethod } from '../../modelling/pattern-forms';
import type { FieldErrors } from '../../modelling/feature-forms';
import type { TopoPick } from '../../model/selection';
import { FieldShell, ScalarField, bodyName } from './fields';
import { isRepeatable } from '../../modelling/pattern-forms';

/** The slot the viewport's picks currently go to. */
export type PickSlot = 'seeds' | 'axis' | 'plane';

export interface EngineIssue {
  readonly field?: keyof FieldErrors | undefined;
  readonly message: string;
}

/** What the repeat part shows and asks for. The dialog derives the seeds from the list and the picked faces. */
export interface RepeatProps {
  /** Starts picking faces in the view: the input is shown, and a click on a face adds its feature. */
  readonly onPickFaces: () => void;
  /** Features ticked in the list. */
  readonly chosen: ReadonlySet<Id>;
  /** Features the picked faces belong to (they show as ticked too). */
  readonly faceFeatures: ReadonlySet<Id>;
  readonly onToggle: (featureId: Id) => void;
  readonly facePicks: readonly TopoPick[];
  readonly faceLabel: (p: TopoPick) => string;
  readonly onRemoveFace: (p: TopoPick) => void;
}

/** The repeat part shared by a pattern and a mirror. */
export function RepeatFields(props: RepeatProps & { whole: boolean; onWhole: (v: boolean) => void; doc: ModelDocument; error?: string | undefined }) {
  const { whole, onWhole, doc, chosen, faceFeatures, onToggle, facePicks, faceLabel, onRemoveFace, error } = props;
  const rows = doc.features.filter(isRepeatable);
  return (
    <fieldset className="dialog-fieldset" aria-describedby={error ? 'repeat-error' : undefined}>
      <legend>Repeat</legend>
      <label className="check-row">
        <input type="checkbox" checked={whole} data-testid="field-whole" onChange={(e) => onWhole(e.target.checked)} />
        Whole part
      </label>
      {!whole ? (
        <>
          <p className="field-hint" data-testid="repeat-hint">
            Tick the features in the list, or click a face of each one in the view. A feature is added with its faces.
          </p>
          <div className="dialog-row">
            <button type="button" className="btn" data-testid="repeat-pick-faces" onClick={props.onPickFaces}>
              Pick faces in the view
            </button>
          </div>
          {rows.length === 0 ? (
            <p className="field-hint" data-testid="repeat-empty">
              Only holes and extrudes can be repeated, and there are none yet. Make one first, or choose Whole part.
            </p>
          ) : (
            <ul className="region-list" aria-label="Features to repeat" data-testid="repeat-list">
              {rows.map((f) => {
                const on = chosen.has(f.id) || faceFeatures.has(f.id);
                return (
                  <li key={f.id}>
                    <label className="check-row">
                      <input type="checkbox" checked={on} data-testid={`repeat-${f.id}`} onChange={() => onToggle(f.id)} />
                      <span>
                        {f.name}
                        <span className="muted"> · {f.kind}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {facePicks.length > 0 ? (
            <ul className="pick-list" aria-label="Picked faces" data-testid="repeat-faces">
              {facePicks.map((p) => (
                <li key={p.key} className="pick-item">
                  <span>{faceLabel(p)}</span>
                  <button type="button" className="icon-button" aria-label="Remove this face" data-testid="repeat-remove-face" onClick={() => onRemoveFace(p)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="field-hint" data-testid="repeat-whole">
          The whole body is repeated: every feature in it, as one copy.
        </p>
      )}
      {error ? (
        <p className="field-error" id="repeat-error" role="alert" data-testid="repeat-error">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** The body the copies go on or the mirror takes. */
export function TargetField({ value, onChange, doc, bodies, error, label }: { value: string; onChange: (v: string) => void; doc: ModelDocument; bodies: Readonly<Record<Id, unknown>>; error?: string | undefined; label: string }) {
  return (
    <FieldShell id="repeat-target-select" label={label} error={error}>
      <select id="repeat-target-select" className="dialog-input" value={value} data-testid="field-repeat-target" onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a body</option>
        {Object.keys(bodies).map((id) => (
          <option key={id} value={id}>
            {bodyName(doc, id)}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

export function PatternFields(props: {
  draft: PatternDraft;
  update: (p: Partial<PatternDraft>) => void;
  errors: FieldErrors;
  issue: EngineIssue | null;
  env: Env;
  doc: ModelDocument;
  bodies: Readonly<Record<Id, unknown>>;
  repeat: RepeatProps;
  axisPick: AxisPick | null;
  axisPicking: boolean;
  axisKind: 'edge' | 'face';
  onAxisPicking: (v: boolean) => void;
  onAxisKind: (k: 'edge' | 'face') => void;
  onAxisLabel: (p: AxisPick) => string;
  onClearAxis: () => void;
}) {
  const { draft, update, errors, issue, env, doc, bodies, repeat, axisPick, axisPicking, axisKind, onAxisPicking, onAxisKind, onAxisLabel, onClearAxis } = props;
  const issueFor = (f: keyof FieldErrors): string | undefined => (issue?.field === f ? issue.message : undefined);
  const axisValue = draft.axisMode === 'pick' ? 'pick' : draft.originAxis;
  const setAxis = (v: string) => {
    if (v === 'pick') {
      update({ axisMode: 'pick' });
      onAxisPicking(true);
      return;
    }
    onAxisPicking(false);
    update({ axisMode: 'origin', originAxis: v as 'X' | 'Y' | 'Z' });
  };
  const axisError = errors.axis ?? issueFor('axis');
  return (
    <>
      <div className="dialog-row">
        <FieldShell id="pattern-method" label="Pattern">
          <select id="pattern-method" className="dialog-input" value={draft.method} data-testid="field-pattern-method" onChange={(e) => update({ method: e.target.value as PatternMethod })}>
            <option value="linear">Linear</option>
            <option value="circular">Circular</option>
          </select>
        </FieldShell>
      </div>
      <RepeatFields {...repeat} whole={draft.whole} onWhole={(v) => update({ whole: v })} doc={doc} error={errors.features ?? issueFor('features')} />
      <TargetField label="Body to repeat on" value={draft.target} onChange={(v) => update({ target: v })} doc={doc} bodies={bodies} error={errors.target ?? issueFor('target')} />
      <fieldset className="dialog-fieldset" aria-describedby={axisError ? 'axis-msg' : undefined}>
        <legend>{draft.method === 'linear' ? 'Direction' : 'Axis'}</legend>
        <FieldShell id="axis-select" label={draft.method === 'linear' ? 'Along' : 'Around'}>
          <select id="axis-select" className="dialog-input" value={axisValue} data-testid="field-axis-choice" onChange={(e) => setAxis(e.target.value)}>
            <option value="X">Origin X axis</option>
            <option value="Y">Origin Y axis</option>
            <option value="Z">Origin Z axis</option>
            <option value="pick">Picked in the view</option>
          </select>
        </FieldShell>
        {draft.axisMode === 'pick' ? (
          <div className="axis-pick" data-testid="axis-pick">
            <div className="dialog-row">
              <button type="button" className={`btn ${axisPicking ? 'is-selected' : ''}`} aria-pressed={axisPicking} data-testid="axis-pick-start" onClick={() => onAxisPicking(!axisPicking)}>
                {axisPicking ? 'Picking: click the axis' : 'Pick the axis in the view'}
              </button>
              <select className="dialog-input" aria-label="Pick kind" value={axisKind} data-testid="field-axis-kind" onChange={(e) => onAxisKind(e.target.value as 'edge' | 'face')}>
                <option value="edge">Straight or circular edge</option>
                <option value="face">Round face</option>
              </select>
            </div>
            <p className="field-hint" data-testid="axis-pick-label">
              {axisPick ? onAxisLabel(axisPick) : 'Nothing picked yet.'}
              {axisPick ? (
                <>
                  {' '}
                  <button type="button" className="link-button" data-testid="axis-clear" onClick={onClearAxis}>
                    Clear
                  </button>
                </>
              ) : null}
            </p>
          </div>
        ) : null}
        {axisError ? (
          <p className="field-error" id="axis-msg" role="alert" data-testid="axis-error">
            {axisError}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>{draft.method === 'linear' ? 'Copies' : 'Copies around'}</legend>
        <ScalarField label="Count" testId="field-count" text={draft.count} dim={DIMENSIONLESS} env={env} error={errors.count ?? issueFor('count')} onChange={(v) => update({ count: v })} />
        {draft.method === 'linear' ? (
          <ScalarField label="Spacing" testId="field-spacing" text={draft.spacing} dim={LENGTH} env={env} error={errors.spacing ?? issueFor('spacing')} onChange={(v) => update({ spacing: v })} />
        ) : (
          <>
            <label className="check-row">
              <input type="checkbox" checked={draft.fullCircle} data-testid="field-full-circle" onChange={(e) => update({ fullCircle: e.target.checked })} />
              Full circle
            </label>
            {!draft.fullCircle ? (
              <ScalarField label="Angle" testId="field-angle" text={draft.angle} dim={ANGLE} env={env} error={errors.angle ?? issueFor('angle')} onChange={(v) => update({ angle: v })} />
            ) : null}
          </>
        )}
      </fieldset>
    </>
  );
}

export function MirrorFields(props: {
  draft: MirrorDraft;
  update: (p: Partial<MirrorDraft>) => void;
  errors: FieldErrors;
  issue: EngineIssue | null;
  doc: ModelDocument;
  bodies: Readonly<Record<Id, unknown>>;
  repeat: RepeatProps;
  planeLabel: string | null;
  planePicking: boolean;
  onPlanePicking: (v: boolean) => void;
}) {
  const { draft, update, errors, issue, doc, bodies, repeat, planeLabel, planePicking, onPlanePicking } = props;
  const issueFor = (f: keyof FieldErrors): string | undefined => (issue?.field === f ? issue.message : undefined);
  const planeValue = draft.planeMode === 'origin' ? draft.originPlane : draft.planeMode;
  const setPlane = (v: string) => {
    if (v === 'face') {
      update({ planeMode: 'face' });
      onPlanePicking(true);
      return;
    }
    onPlanePicking(false);
    if (v === 'XY' || v === 'YZ' || v === 'XZ') update({ planeMode: 'origin', originPlane: v });
  };
  const planeError = errors.plane ?? issueFor('plane');
  return (
    <>
      <RepeatFields {...repeat} whole={draft.whole} onWhole={(v) => update({ whole: v })} doc={doc} error={errors.features ?? issueFor('features')} />
      <TargetField label="Body to mirror" value={draft.target} onChange={(v) => update({ target: v })} doc={doc} bodies={bodies} error={errors.target ?? issueFor('target')} />
      <fieldset className="dialog-fieldset" aria-describedby={planeError ? 'plane-msg' : undefined}>
        <legend>Mirror plane</legend>
        <FieldShell id="plane-select" label="Plane">
          <select id="plane-select" className="dialog-input" value={planeValue} data-testid="field-plane" onChange={(e) => setPlane(e.target.value)}>
            <option value="YZ">Origin YZ plane (Right)</option>
            <option value="XZ">Origin XZ plane (Front)</option>
            <option value="XY">Origin XY plane (Top)</option>
            <option value="face">Flat face in the view</option>
            {draft.planeMode === 'referencePlane' ? <option value="referencePlane">Reference plane</option> : null}
          </select>
        </FieldShell>
        {draft.planeMode === 'face' ? (
          <div className="axis-pick">
            <button type="button" className={`btn ${planePicking ? 'is-selected' : ''}`} aria-pressed={planePicking} data-testid="plane-pick-start" onClick={() => onPlanePicking(!planePicking)}>
              {planePicking ? 'Picking: click a flat face' : 'Pick a flat face'}
            </button>
            <p className="field-hint" data-testid="plane-pick-label">
              {planeLabel ?? 'Nothing picked yet.'}
            </p>
          </div>
        ) : null}
        {planeError ? (
          <p className="field-error" id="plane-msg" role="alert" data-testid="plane-error">
            {planeError}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Result</legend>
        <label className="check-row">
          <input type="checkbox" checked={draft.join} data-testid="field-join" onChange={(e) => update({ join: e.target.checked })} />
          Join the result to the body
        </label>
        {!draft.join ? (
          <p className="field-hint" data-testid="join-off-note">
            Not joined: the mirror makes a new part. A hole cannot be mirrored into a new part.
          </p>
        ) : null}
        {errors.join || issueFor('join') ? (
          <p className="field-error" role="alert" data-testid="join-error">
            {errors.join ?? issueFor('join')}
          </p>
        ) : null}
      </fieldset>
    </>
  );
}

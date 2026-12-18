// The fields of the Move, Rotate and Scale dialogs (P8-03). Each has the body it changes (a radio in a list of the bodies,
// as Split does), its dimensions, a Copy checkbox that keeps the original, and one line that says what the step will do.
// These components only show the draft and ask for changes; the draft is built and checked in modelling/transform-forms.ts.

import type { ModelDocument } from '@cad/document';
import { ANGLE, DIMENSIONLESS, LENGTH, type Id } from '@cad/document';
import { useCallback, useEffect, useState } from 'react';
import {
  moveSummary,
  rotateSummary,
  scaleSummary,
  TRANSFORM_AXES,
  type MoveDraft,
  type RotateDraft,
  type ScaleDraft,
  type TransformAxis,
} from '../../modelling/transform-forms';
import { checkScalar, envFromValues, type FieldErrors } from '../../modelling/feature-forms';
import { useCurvePick } from '../../sketch-regions';
import type { CurveTarget } from '../../sketch-regions/curve-pick';
import { bodyName, FieldShell, ScalarField } from './fields';

/** The parameter environment the expressions are read in (see feature-forms.ts). */
type Env = ReturnType<typeof envFromValues>;

/** The bodies the step can change, as a list of radios. Empty when the part has no body yet. Shared with Rib (P8-04). */
export function BodyChoice({
  doc,
  bodies,
  target,
  error,
  onChoose,
  verb,
}: {
  doc: ModelDocument;
  bodies: Readonly<Record<string, unknown>>;
  target: Id | '';
  error: string | undefined;
  onChoose: (id: Id) => void;
  verb: string;
}) {
  const ids = Object.keys(bodies);
  return (
    <fieldset className="dialog-fieldset">
      <legend>Body</legend>
      {ids.length === 0 ? (
        <p className="field-hint" data-testid="transform-no-bodies">
          There are no bodies yet. Extrude a sketch first.
        </p>
      ) : (
        <div className="combine-grid is-single" role="group" aria-label="Bodies">
          <span className="combine-head">Body</span>
          <span className="combine-head">{verb}</span>
          {ids.map((id) => {
            const name = bodyName(doc, id);
            return (
              <span key={id} style={{ display: 'contents' }}>
                <span className="combine-name" title={name}>
                  {name}
                </span>
                <input
                  type="radio"
                  className="combine-pick"
                  name="transform-body"
                  aria-label={`${name} is the body to ${verb.toLowerCase()}`}
                  checked={target === id}
                  onChange={() => onChoose(id)}
                  data-testid={`transform-body-${id}`}
                />
              </span>
            );
          })}
        </div>
      )}
      {error ? (
        <p className="field-error" role="alert" data-testid="transform-target-error">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Copy: the moved body becomes a new body and the original stays where it was. */
function CopyChoice({ copy, onChange }: { copy: boolean; onChange: (v: boolean) => void }) {
  return (
    <fieldset className="dialog-fieldset">
      <legend>Result</legend>
      <label className="check-row">
        <input type="checkbox" checked={copy} data-testid="field-copy" onChange={(e) => onChange(e.target.checked)} />
        Copy: keep the original body and make the result a new body
      </label>
    </fieldset>
  );
}

function Summary({ text }: { text: string }) {
  return (
    <p className="field-hint" data-testid="transform-summary">
      {text}
    </p>
  );
}

interface MoveProps {
  draft: MoveDraft;
  update: (p: Partial<MoveDraft>) => void;
  errors: FieldErrors;
  env: Env;
  doc: ModelDocument;
  bodies: Readonly<Record<string, unknown>>;
}

export function MoveFields({ draft, update, errors, env, doc, bodies }: MoveProps) {
  const name = draft.target === '' ? '' : bodyName(doc, draft.target);
  return (
    <>
      <BodyChoice doc={doc} bodies={bodies} target={draft.target} error={errors.target} onChoose={(id) => update({ target: id })} verb="Move" />
      <fieldset className="dialog-fieldset">
        <legend>Offset</legend>
        <ScalarField label="Along X" testId="field-offset-x" text={draft.x} dim={LENGTH} env={env} onChange={(v) => update({ x: v })} />
        <ScalarField label="Along Y" testId="field-offset-y" text={draft.y} dim={LENGTH} env={env} onChange={(v) => update({ y: v })} />
        <ScalarField label="Along Z" testId="field-offset-z" text={draft.z} dim={LENGTH} env={env} onChange={(v) => update({ z: v })} />
      </fieldset>
      <CopyChoice copy={draft.copy} onChange={(v) => update({ copy: v })} />
      <Summary text={name === '' ? 'Choose a body to see the result.' : [draft.x, draft.y, draft.z].every((t) => checkScalar(t, LENGTH, env).ok) ? moveSummary(draft, name) : 'Enter each offset as a length to see the result.'} />
    </>
  );
}

interface RotateProps {
  draft: RotateDraft;
  update: (p: Partial<RotateDraft>) => void;
  errors: FieldErrors;
  env: Env;
  doc: ModelDocument;
  bodies: Readonly<Record<string, unknown>>;
}

export function RotateFields({ draft, update, errors, env, doc, bodies }: RotateProps) {
  const name = draft.target === '' ? '' : bodyName(doc, draft.target);
  const choose = (axis: TransformAxis) => update({ axis, keptAxis: undefined });
  // A straight line of a sketch as the axis (P8-06), picked in the view as the sweep path is. A click on a curve that is not a
  // straight line, or on a helix, is refused in words and the pick goes on being off until the user asks again.
  const [picking, setPicking] = useState(false);
  const [pickRefusal, setPickRefusal] = useState<string | null>(null);
  const onLinePick = useCallback(
    (t: CurveTarget) => {
      setPicking(false);
      if (t.kind !== 'sketch') {
        setPickRefusal('That is a helix. A rotate axis is a straight line of a sketch, or X, Y or Z.');
        return;
      }
      const sketch = doc.features.find((f) => f.id === t.sketchId);
      const entity = sketch && sketch.kind === 'sketch' ? sketch.entities.find((e) => e.id === t.curveId) : undefined;
      if (!entity || entity.kind !== 'line') {
        setPickRefusal('That curve is not a straight line. Pick a line of a sketch, or choose X, Y or Z.');
        return;
      }
      setPickRefusal(null);
      update({ axis: null, keptAxis: { kind: 'sketchLine', sketchId: t.sketchId, lineId: t.curveId } });
    },
    [doc, update],
  );
  useCurvePick(picking ? onLinePick : null);
  // Escape stops the pick and keeps the dialog open. The listener runs first (capture), so the dialog does not close.
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setPicking(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [picking]);
  const kept = draft.keptAxis;
  const keptLine = kept?.kind === 'sketchLine' ? kept : undefined;
  const keptSketch = keptLine ? doc.features.find((f) => f.id === keptLine.sketchId) : undefined;
  const lineWords = keptLine ? `the line of ${keptSketch?.name ?? 'a sketch'}` : undefined;
  return (
    <>
      <BodyChoice doc={doc} bodies={bodies} target={draft.target} error={errors.target} onChoose={(id) => update({ target: id })} verb="Rotate" />
      <fieldset className="dialog-fieldset">
        <legend>Axis</legend>
        <p className="field-hint">The axis runs through the model origin, or along a straight line drawn in a sketch.</p>
        <div className="view-toggle" role="radiogroup" aria-label="Rotation axis">
          {TRANSFORM_AXES.map((a) => (
            <label key={a} className={`view-choice ${draft.axis === a ? 'is-selected' : ''}`}>
              <input type="radio" name="rotate-axis" checked={draft.axis === a} onChange={() => choose(a)} data-testid={`field-axis-${a}`} />
              {a} axis
            </label>
          ))}
        </div>
        <div className="op-row">
          <button type="button" className="btn btn-quiet" data-testid="pick-axis-line" aria-pressed={picking} onClick={() => { setPickRefusal(null); setPicking((p) => !p); }}>
            {picking ? 'Stop picking' : 'Pick a line in the view'}
          </button>
        </div>
        {picking ? (
          <p className="field-hint" data-testid="pick-axis-hint">
            Click a straight line of a sketch in the view. Its direction runs from its start to its end. Escape stops picking.
          </p>
        ) : null}
        {pickRefusal ? (
          <p className="field-error" role="alert" data-testid="pick-axis-error">
            {pickRefusal}
          </p>
        ) : null}
        {keptLine ? (
          <p className="field-note" data-testid="rotate-kept-axis">
            This rotation turns about {lineWords}, from its start to its end. Choose X, Y or Z, or pick another line, to change it.
          </p>
        ) : draft.axis === null ? (
          <p className="field-note" data-testid="rotate-kept-axis">
            This rotation keeps the edge or cylinder axis it was made with. Choose X, Y or Z to change it.
          </p>
        ) : null}
        {errors.axis ? (
          <p className="field-error" role="alert" data-testid="field-axis-error">
            {errors.axis}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Angle</legend>
        <ScalarField label="Angle" testId="field-angle" text={draft.angle} dim={ANGLE} env={env} error={errors.angle} onChange={(v) => update({ angle: v })} />
        <p className="field-hint">A positive angle turns the body the right-hand way about the axis. Use a negative angle to turn the other way.</p>
      </fieldset>
      <CopyChoice copy={draft.copy} onChange={(v) => update({ copy: v })} />
      <Summary text={name === '' ? 'Choose a body to see the result.' : checkScalar(draft.angle, ANGLE, env).ok ? rotateSummary(draft, name, lineWords) : 'Enter an angle to see the result.'} />
    </>
  );
}

interface ScaleProps {
  draft: ScaleDraft;
  update: (p: Partial<ScaleDraft>) => void;
  errors: FieldErrors;
  env: Env;
  doc: ModelDocument;
  bodies: Readonly<Record<string, unknown>>;
}

export function ScaleFields({ draft, update, errors, env, doc, bodies }: ScaleProps) {
  const name = draft.target === '' ? '' : bodyName(doc, draft.target);
  return (
    <>
      <BodyChoice doc={doc} bodies={bodies} target={draft.target} error={errors.target} onChoose={(id) => update({ target: id })} verb="Scale" />
      <fieldset className="dialog-fieldset">
        <legend>Factor</legend>
        <FactorField text={draft.factor} env={env} error={errors.factor} onChange={(v) => update({ factor: v })} />
        <p className="field-hint">Scales every length by the factor about the model origin: 2 doubles the size and multiplies the volume by 8.</p>
      </fieldset>
      <CopyChoice copy={draft.copy} onChange={(v) => update({ copy: v })} />
      <Summary text={name === '' ? 'Choose a body to see the result.' : factorIsValid(draft.factor, env) ? scaleSummary(draft, name) : 'Enter a factor above zero to see the result.'} />
    </>
  );
}

/** A factor is a plain number above zero: the same test the builder applies. */
function factorIsValid(text: string, env: Env): boolean {
  const c = checkScalar(text, DIMENSIONLESS, env);
  return c.ok && c.value > 0;
}

/** A plain number above zero, shown with its value beside it. Units are refused here with a sentence that says what to type. */
function FactorField({ text, env, error, onChange }: { text: string; env: Env; error: string | undefined; onChange: (v: string) => void }) {
  const id = 'field-factor-input';
  const check = checkScalar(text, DIMENSIONLESS, env);
  const ok = factorIsValid(text, env);
  const message = error ?? (ok ? undefined : check.ok ? 'The factor must be greater than zero. A factor of 1 keeps the size.' : 'The factor must be a plain number greater than zero, such as 2.');
  return (
    <FieldShell id={id} label="Scale factor" error={message}>
      <div className="expr-row">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          className="dialog-input"
          value={text}
          data-testid="field-factor"
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `${id}-error` : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
        {ok && !message ? (
          <span className="expr-live" data-testid="field-factor-live">
            {`= ${Number((check.ok ? check.value : 0).toFixed(6))}`}
          </span>
        ) : null}
      </div>
    </FieldShell>
  );
}

// The fields of the Thicken and Draft dialogs (P8-04). The faces are picked in the view, in the same list as Shell's open faces
// (FeatureDialog shows that list). Thicken takes a thickness and a direction; Draft takes an angle, a pull direction and a neutral
// plane. These components only show the draft and ask for changes; the draft is built and checked in modelling/thicken-draft-forms.ts.

import { ANGLE, LENGTH, type ModelDocument, type PlaneRef } from '@cad/document';
import { checkScalar, envFromValues, type FieldErrors } from '../../modelling/feature-forms';
import {
  thickenSummary,
  tiltSummary,
  type ThickenDirection,
  type ThickenDraft,
  type TiltDraft,
} from '../../modelling/thicken-draft-forms';
import { TRANSFORM_AXES, type TransformAxis } from '../../modelling/transform-forms';
import { bodyName, FieldShell, ScalarField } from './fields';

type Env = ReturnType<typeof envFromValues>;

const DIRECTIONS: { value: ThickenDirection; label: string; help: string }[] = [
  { value: 'outward', label: 'Outward', help: 'The wall grows out of the material, away from the solid.' },
  { value: 'inward', label: 'Inward', help: 'The wall grows into the material, so the body gets smaller.' },
];

/** The neutral plane words: an origin plane by name, or the reference plane's name from the feature list. */
export function neutralName(plane: PlaneRef, doc: ModelDocument): string {
  if (plane.kind === 'origin') return `the ${plane.plane} plane`;
  if (plane.kind === 'referencePlane') return doc.features.find((f) => f.id === plane.featureId)?.name ?? 'a reference plane';
  return 'a flat face';
}

interface ThickenProps {
  draft: ThickenDraft;
  update: (p: Partial<ThickenDraft>) => void;
  errors: FieldErrors;
  env: Env;
  /** The body the picked faces are on, or '' before any face is picked. */
  body: string;
  faceCount: number;
  doc: ModelDocument;
}

export function ThickenFields({ draft, update, errors, env, body, faceCount, doc }: ThickenProps) {
  return (
    <>
      <fieldset className="dialog-fieldset">
        <legend>Wall</legend>
        <ScalarField label="Thickness" testId="field-thickness" text={draft.thickness} dim={LENGTH} env={env} error={errors.thickness} onChange={(v) => update({ thickness: v })} />
        <FieldShell id="thicken-direction" label="Direction">
          <div className="view-toggle" role="radiogroup" aria-label="Thicken direction">
            {DIRECTIONS.map((d) => (
              <label key={d.value} className={`view-choice ${draft.direction === d.value ? 'is-selected' : ''}`} title={d.help}>
                <input type="radio" name="thicken-direction" checked={draft.direction === d.value} onChange={() => update({ direction: d.value })} data-testid={`field-direction-${d.value}`} />
                {d.label}
              </label>
            ))}
          </div>
        </FieldShell>
        <p className="field-hint">{DIRECTIONS.find((d) => d.value === draft.direction)?.help}</p>
      </fieldset>
      <p className="field-hint" data-testid="thicken-summary">
        {summaryOfThicken(draft, env, faceCount, body === '' ? '' : bodyName(doc, body))}
      </p>
    </>
  );
}

interface TiltProps {
  draft: TiltDraft;
  update: (p: Partial<TiltDraft>) => void;
  errors: FieldErrors;
  env: Env;
  doc: ModelDocument;
  body: string;
  faceCount: number;
}

function summaryOfThicken(d: ThickenDraft, env: Env, faceCount: number, bodyLabel: string): string {
  if (faceCount === 0) return 'Pick the faces to thicken in the view to see the result.';
  if (!checkScalar(d.thickness, LENGTH, env).ok) return 'Enter a thickness to see the result.';
  return thickenSummary(d, faceCount, bodyLabel);
}

function summaryOfTilt(d: TiltDraft, env: Env, faceCount: number, bodyLabel: string, neutral: string): string {
  if (faceCount === 0) return 'Pick the faces to draft in the view to see the result.';
  if (!checkScalar(d.angle, ANGLE, env).ok) return 'Enter an angle to see the result.';
  return tiltSummary(d, faceCount, bodyLabel, neutral);
}

/** A pull direction and a neutral plane, one radio each, with the angle. */
export function TiltFields({ draft, update, errors, env, doc, body, faceCount }: TiltProps) {
  const neutral = neutralName(draft.neutral, doc);
  const originPlane = draft.neutral.kind === 'origin' ? draft.neutral.plane : null;
  return (
    <>
      <fieldset className="dialog-fieldset">
        <legend>Angle</legend>
        <ScalarField label="Draft angle" testId="field-angle" text={draft.angle} dim={ANGLE} env={env} error={errors.angle} onChange={(v) => update({ angle: v })} />
        <p className="field-hint">The faces tilt by this angle. Keep it small: a draft of 1 to 10 degrees is typical.</p>
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Pull direction</legend>
        <p className="field-hint">The pull runs through the model origin. Faces are tilted about it.</p>
        <div className="view-toggle" role="radiogroup" aria-label="Pull direction">
          {TRANSFORM_AXES.map((a: TransformAxis) => (
            <label key={a} className={`view-choice ${draft.pull === a ? 'is-selected' : ''}`}>
              <input type="radio" name="draft-pull" checked={draft.pull === a} onChange={() => update({ pull: a, keptPull: undefined })} data-testid={`field-pull-${a}`} />
              {a} axis
            </label>
          ))}
        </div>
        {draft.pull === null ? (
          <p className="field-note" data-testid="draft-kept-pull">
            This draft keeps the edge or cylinder axis it was made with. Choose X, Y or Z to change it.
          </p>
        ) : null}
        {errors.axis ? (
          <p className="field-error" role="alert" data-testid="field-pull-error">
            {errors.axis}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Neutral plane</legend>
        <p className="field-hint">The faces stay still where they meet this plane. Add a reference plane from the feature list to use it.</p>
        <div className="view-toggle" role="radiogroup" aria-label="Neutral plane">
          {(['XY', 'XZ', 'YZ'] as const).map((p) => (
            <label key={p} className={`view-choice ${originPlane === p ? 'is-selected' : ''}`}>
              <input type="radio" name="draft-neutral" checked={originPlane === p} onChange={() => update({ neutral: { kind: 'origin', plane: p } })} data-testid={`field-neutral-${p}`} />
              {p}
            </label>
          ))}
        </div>
        {originPlane === null ? (
          <p className="field-note" data-testid="draft-neutral-name">
            Held at {neutral}. Choose an origin plane here to change it.
          </p>
        ) : null}
        {errors.plane ? (
          <p className="field-error" role="alert" data-testid="field-neutral-error">
            {errors.plane}
          </p>
        ) : null}
      </fieldset>
      <p className="field-hint" data-testid="tilt-summary">
        {summaryOfTilt(draft, env, faceCount, body === '' ? '' : bodyName(doc, body), neutral)}
      </p>
    </>
  );
}

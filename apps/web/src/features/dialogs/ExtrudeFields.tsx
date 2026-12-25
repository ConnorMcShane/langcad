// The fields of an extrude.

import { LENGTH } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { envFromValues, type ExtrudeDraft, type FieldErrors } from '../../modelling/feature-forms';
import { splitPlaneName } from './SplitFields';
import { OperationFields } from './OperationFields';
import { ProfileList } from './ProfileList';
import { bodyName, FieldShell, ScalarField } from './fields';
import type { TopoPick } from '../../model/selection';

export function ExtrudeFields({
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

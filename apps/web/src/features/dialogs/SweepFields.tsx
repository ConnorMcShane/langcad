// The fields of the Sweep dialog (P7-02): the profile, the path (the curves of a sketch in order, or a helix), the corner, the
// orientation, an optional twist, and the operation. The path is filled from the sketch's curves or a helix row of the feature
// list; the profile is clicked in the view, as an extrude's is.

import type { SweepDraft, SweepPathMode } from '../../modelling/sweep-forms';
import { envFromValues } from '../../modelling/feature-forms';
import type { FieldErrors } from '../../modelling/feature-forms';
import { modelling } from '../../modelling/runtime';
import { ANGLE, type Feature, type Id } from '@cad/document';
import { FieldShell, ScalarField } from './fields';
import { OperationFields } from './OperationFields';
import { ProfileList } from './ProfileList';
import { curveKindOf, pathCurvesOf } from './sweep-loft-offers';

type Doc = ReturnType<typeof modelling.getState>['document'];

interface SweepFieldsProps {
  readonly draft: SweepDraft;
  readonly update: (p: Partial<SweepDraft>) => void;
  readonly errors: FieldErrors;
  readonly env: ReturnType<typeof envFromValues>;
  readonly doc: Doc;
  readonly sketches: ReturnType<typeof modelling.getState>['sketches'];
  readonly bodies: ReturnType<typeof modelling.getState>['bodies'];
}

const PATH_MODES: { value: SweepPathMode; label: string }[] = [
  { value: 'curves', label: 'Sketch curves' },
  { value: 'helix', label: 'Helix' },
];

const ORIENTATIONS: { value: SweepDraft['orientation']; label: string }[] = [
  { value: 'follow', label: 'Follow the path' },
  { value: 'upright', label: 'Keep upright (world Z)' },
  { value: 'fixed', label: 'Fixed (least twist)' },
];

export function SweepFields({ draft, update, errors, env, doc, sketches, bodies }: SweepFieldsProps) {
  const sketchesWithCurves = doc.features.filter((f): f is Extract<Feature, { kind: 'sketch' }> => f.kind === 'sketch' && pathCurvesOf(doc, f.id).length > 0);
  const helices = doc.features.filter((f) => f.kind === 'helix');
  const sketchName = (id: Id) => doc.features.find((f) => f.id === id)?.name ?? 'sketch';

  const takeSketch = (sketchId: Id | '') => {
    if (sketchId === '') update({ pathSketch: '', curves: [] });
    else update({ pathMode: 'curves', pathSketch: sketchId, curves: pathCurvesOf(doc, sketchId), helix: '', edges: [] });
  };
  const moveCurve = (index: number, by: -1 | 1) => {
    const to = index + by;
    if (to < 0 || to >= draft.curves.length) return;
    const next = [...draft.curves];
    const [moved] = next.splice(index, 1);
    next.splice(to, 0, moved!);
    update({ curves: next });
  };
  const removeCurve = (index: number) => update({ curves: draft.curves.filter((_, i) => i !== index) });

  return (
    <>
      <ProfileList label="Profile" profiles={draft.profiles} error={errors.profiles} doc={doc} sketches={sketches} onChange={(profiles) => update({ profiles })} />

      <fieldset className="dialog-fieldset" aria-describedby={errors.path ? 'path-error' : undefined}>
        <legend>Path</legend>
        <div className="op-row" role="radiogroup" aria-label="Path kind">
          {PATH_MODES.map((m) => (
            <label key={m.value} className={`op-choice ${draft.pathMode === m.value ? 'is-selected' : ''}`}>
              <input type="radio" name="path-mode" value={m.value} checked={draft.pathMode === m.value} data-testid={`path-${m.value}`} onChange={() => update({ pathMode: m.value })} />
              {m.label}
            </label>
          ))}
        </div>

        {draft.pathMode === 'curves' ? (
          <div data-testid="path-curves-panel">
            <FieldShell id="path-sketch" label="Sketch">
              <select id="path-sketch" className="dialog-input" value={draft.pathSketch} data-testid="field-path-sketch" onChange={(e) => takeSketch(e.target.value as Id | '')}>
                <option value="">Choose a sketch</option>
                {sketchesWithCurves.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </FieldShell>
            {draft.curves.length > 0 ? (
              <ol className="region-list" aria-label="Path curves, in order" data-testid="path-curve-list">
                {draft.curves.map((c, i) => (
                  <li key={c}>
                    <span>
                      Curve {i + 1}: {curveKindOf(doc, draft.pathSketch as Id, c)} of {sketchName(draft.pathSketch as Id)}
                    </span>{' '}
                    <button type="button" className="btn btn-quiet" onClick={() => moveCurve(i, -1)} aria-label={`Move curve ${i + 1} up`} disabled={i === 0}>
                      Up
                    </button>{' '}
                    <button type="button" className="btn btn-quiet" onClick={() => moveCurve(i, 1)} aria-label={`Move curve ${i + 1} down`} disabled={i === draft.curves.length - 1}>
                      Down
                    </button>{' '}
                    <button type="button" className="btn btn-quiet" onClick={() => removeCurve(i)} aria-label={`Remove curve ${i + 1}`}>
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}
            <p className="field-hint">The path runs through the curves in this order, and each must start where the one before ends. A sketch row in the feature list takes all its curves.</p>
          </div>
        ) : null}

        {draft.pathMode === 'helix' ? (
          <FieldShell id="path-helix" label="Helix" error={errors.path}>
            <select id="path-helix" className="dialog-input" value={draft.helix} data-testid="field-helix" onChange={(e) => update({ helix: e.target.value as Id | '' })}>
              <option value="">Choose a helix</option>
              {helices.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
            {helices.length === 0 ? <p className="field-hint">No helix yet. Add one with the Helix tool, then choose it here.</p> : null}
          </FieldShell>
        ) : null}

        {draft.pathMode === 'edges' ? (
          <p className="field-note" data-testid="path-edges-note">
            This sweep follows edges of the body. Edge paths are not built yet, so it cannot regenerate. Choose sketch curves or a helix.
          </p>
        ) : null}
        {errors.path && draft.pathMode === 'curves' ? (
          <p className="field-error" id="path-error" role="alert">
            {errors.path}
          </p>
        ) : null}
      </fieldset>

      <FieldShell id="field-corner" label="Corner">
        <select id="field-corner" className="dialog-input" value={draft.corner} data-testid="field-corner" onChange={(e) => update({ corner: e.target.value as SweepDraft['corner'] })}>
          <option value="mitre">Mitre (sharp)</option>
          <option value="round">Round</option>
        </select>
      </FieldShell>

      <FieldShell id="field-orientation" label="Orientation" error={errors.twist}>
        <select id="field-orientation" className="dialog-input" value={draft.orientation} data-testid="field-orientation" onChange={(e) => update({ orientation: e.target.value as SweepDraft['orientation'] })}>
          {ORIENTATIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </FieldShell>

      <ScalarField label="Twist (optional)" testId="field-twist" text={draft.twist} dim={ANGLE} env={env} error={errors.twist} onChange={(v) => update({ twist: v })} />

      <OperationFields operation={draft.operation} target={draft.target} error={errors.target} doc={doc} bodies={bodies} onChange={(p) => update(p)} />
    </>
  );
}

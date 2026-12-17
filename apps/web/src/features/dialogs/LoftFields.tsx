// The fields of the Loft dialog (P7-02): the sections in order, with a list to move and remove them, an optional end point (a
// point of a sketch), smooth or ruled, and the operation. A section is added from a sketch's first closed region, either from
// the select here or from a sketch row of the feature list.

import type { Feature, Id } from '@cad/document';
import type { LoftDraft } from '../../modelling/loft-forms';
import { moveSection } from '../../modelling/loft-forms';
import type { FieldErrors } from '../../modelling/feature-forms';
import { modelling } from '../../modelling/runtime';
import { separatePoints } from '../../sketch-points/separate-points';
import { FieldShell } from './fields';
import { OperationFields } from './OperationFields';
import { profileRefOf } from './sweep-loft-offers';

type Doc = ReturnType<typeof modelling.getState>['document'];

interface LoftFieldsProps {
  readonly draft: LoftDraft;
  readonly update: (p: Partial<LoftDraft>) => void;
  readonly errors: FieldErrors;
  readonly doc: Doc;
  readonly sketches: ReturnType<typeof modelling.getState>['sketches'];
  readonly bodies: ReturnType<typeof modelling.getState>['bodies'];
}

export function LoftFields({ draft, update, errors, doc, sketches, bodies }: LoftFieldsProps) {
  const sketchFeatures = doc.features.filter((f): f is Extract<Feature, { kind: 'sketch' }> => f.kind === 'sketch');
  const withRegions = sketchFeatures.filter((s) => (sketches.get(s.id)?.regions.length ?? 0) > 0);
  const nameOf = (id: Id) => doc.features.find((f) => f.id === id)?.name ?? 'sketch';
  const endSketch = sketchFeatures.find((s) => s.id === draft.endSketch);
  const endPoints = endSketch ? separatePoints(endSketch.entities) : [];

  const addSection = (sketchId: Id | '') => {
    if (sketchId === '') return;
    const region = sketches.get(sketchId)?.regions[0];
    if (!region) return;
    update({ profiles: [...draft.profiles, profileRefOf(sketchId, region)] });
  };
  const removeSection = (index: number) => update({ profiles: draft.profiles.filter((_, i) => i !== index) });

  return (
    <>
      <fieldset className="dialog-fieldset" aria-describedby={errors.profiles ? 'sections-error' : undefined}>
        <legend>Sections</legend>
        {draft.profiles.length > 0 ? (
          <ol className="region-list" aria-label="Sections, in order" data-testid="section-list">
            {draft.profiles.map((p, i) => (
              <li key={`${p.sketchId}-${i}`}>
                <span>
                  Section {i + 1}: {nameOf(p.sketchId)}, region 1
                </span>{' '}
                <button type="button" className="btn btn-quiet" onClick={() => update({ profiles: moveSection(draft.profiles, i, -1) })} aria-label={`Move section ${i + 1} up`} disabled={i === 0} data-testid={`section-up-${i}`}>
                  Up
                </button>{' '}
                <button type="button" className="btn btn-quiet" onClick={() => update({ profiles: moveSection(draft.profiles, i, 1) })} aria-label={`Move section ${i + 1} down`} disabled={i === draft.profiles.length - 1} data-testid={`section-down-${i}`}>
                  Down
                </button>{' '}
                <button type="button" className="btn btn-quiet" onClick={() => removeSection(i)} aria-label={`Remove section ${i + 1}`} data-testid={`section-remove-${i}`}>
                  Remove
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="field-hint" data-testid="section-empty">
            No sections yet. A loft needs two or more, in order.
          </p>
        )}
        <FieldShell id="field-add-section" label="Add a section from" error={errors.profiles}>
          <select id="field-add-section" className="dialog-input" value="" data-testid="field-add-section" onChange={(e) => addSection(e.target.value as Id | '')}>
            <option value="">Choose a sketch</option>
            {withRegions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </FieldShell>
        {errors.profiles && draft.profiles.length >= 2 ? (
          <p className="field-error" id="sections-error" role="alert">
            {errors.profiles}
          </p>
        ) : null}
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Shape</legend>
        <div className="op-row" role="radiogroup" aria-label="Shape between sections">
          <label className={`op-choice ${!draft.ruled ? 'is-selected' : ''}`}>
            <input type="radio" name="loft-shape" value="smooth" checked={!draft.ruled} data-testid="loft-smooth" onChange={() => update({ ruled: false })} />
            Smooth
          </label>
          <label className={`op-choice ${draft.ruled ? 'is-selected' : ''}`}>
            <input type="radio" name="loft-shape" value="ruled" checked={draft.ruled} data-testid="loft-ruled" onChange={() => update({ ruled: true })} />
            Ruled (straight between sections)
          </label>
        </div>
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>End point (optional)</legend>
        <FieldShell id="field-end-sketch" label="Sketch" error={errors.endPoint}>
          <select
            id="field-end-sketch"
            className="dialog-input"
            value={draft.endSketch}
            data-testid="field-end-sketch"
            onChange={(e) => update({ endSketch: e.target.value as Id | '', endPoint: '' })}
          >
            <option value="">No end point</option>
            {sketchFeatures
              .filter((s) => separatePoints(s.entities).length > 0)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </FieldShell>
        {draft.endSketch !== '' ? (
          <FieldShell id="field-end-point" label="Point">
            <select id="field-end-point" className="dialog-input" value={draft.endPoint} data-testid="field-end-point" onChange={(e) => update({ endPoint: e.target.value as Id | '' })}>
              <option value="">Choose a point</option>
              {endPoints.map((pt, i) => (
                <option key={pt.id} value={pt.id}>
                  Point {i + 1}
                </option>
              ))}
            </select>
          </FieldShell>
        ) : null}
      </fieldset>

      <OperationFields operation={draft.operation} target={draft.target} error={errors.target} doc={doc} bodies={bodies} onChange={(p) => update(p)} />
    </>
  );
}

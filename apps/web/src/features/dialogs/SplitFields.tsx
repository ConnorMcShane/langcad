// The fields of a Split dialog (P7-01): the body to cut, the cutting plane, which sides are kept and whether they are flipped.
// The body is chosen with a radio in the list of bodies. The plane is an origin plane or a plane of the feature list (clicked
// there, or clicked in the view), or a flat face clicked in the view. A face clicked in the view is the plane, not the body.

import type { ModelDocument, PlaneRef } from '@cad/document';
import { SPLIT_KEEPS, splitSummary, type SplitDraft, type SplitKeep } from '../../modelling/split-forms';
import type { FieldErrors } from '../../modelling/feature-forms';
import { bodyName } from './fields';

interface SplitProps {
  readonly draft: SplitDraft;
  readonly update: (p: Partial<SplitDraft>) => void;
  readonly errors: FieldErrors;
  readonly doc: ModelDocument;
  /** The bodies just before this feature, by id. */
  readonly bodies: Readonly<Record<string, unknown>>;
  /** The name of a flat face picked in the view, when there is one: it is the plane while it is chosen. */
  readonly faceLabel: string | null;
}

/** The name a plane has in the dialog and in the result sentence. */
export function splitPlaneName(plane: PlaneRef | null, doc: ModelDocument, faceLabel: string | null): string {
  if (faceLabel) return faceLabel;
  if (!plane) return 'no plane yet';
  if (plane.kind === 'origin') return `the ${plane.plane} plane`;
  if (plane.kind === 'referencePlane') return doc.features.find((f) => f.id === plane.featureId)?.name ?? 'a plane';
  return 'a flat face';
}

export function SplitFields({ draft, update, errors, doc, bodies, faceLabel }: SplitProps) {
  const ids = Object.keys(bodies);
  const planeName = splitPlaneName(draft.plane, doc, faceLabel);
  const planeChosen = faceLabel !== null || draft.plane !== null;
  return (
    <>
      <fieldset className="dialog-fieldset">
        <legend>Body</legend>
        <p className="field-hint">Choose the body in the list. Click a flat face in the view to choose the plane.</p>
        {ids.length === 0 ? (
          <p className="field-hint" data-testid="split-no-bodies">
            There are no bodies yet. Extrude a sketch first.
          </p>
        ) : (
          <div className="combine-grid" role="group" aria-label="Bodies">
            <span className="combine-head">Body</span>
            <span className="combine-head">Cut</span>
            {ids.map((id) => {
              const name = bodyName(doc, id);
              return (
                <span key={id} className="split-body-row" style={{ display: 'contents' }}>
                  <span className="combine-name" title={name}>{name}</span>
                  <input
                    type="radio"
                    className="combine-pick"
                    name="split-body"
                    aria-label={`${name} is the body to cut`}
                    checked={draft.target === id}
                    onChange={() => update({ target: id })}
                    data-testid={`split-body-${id}`}
                  />
                </span>
              );
            })}
          </div>
        )}
        {errors.target ? (
          <p className="field-error" role="alert" data-testid="split-target-error">
            {errors.target}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Plane</legend>
        <p className="field-hint">Click a plane or a flat face in the view, or click a plane in the feature list.</p>
        <p className="field-value" data-testid="split-plane">
          {planeChosen ? `Cut with ${planeName}` : 'No plane yet'}
        </p>
        {errors.plane ? (
          <p className="field-error" role="alert" data-testid="split-plane-error">
            {errors.plane}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Sides</legend>
        {SPLIT_KEEPS.map((k) => (
          <label key={k.keep} className="check-row">
            <input
              type="radio"
              name="split-keep"
              checked={draft.keep === k.keep}
              onChange={() => update({ keep: k.keep as SplitKeep })}
              data-testid={`split-keep-${k.keep}`}
            />
            {k.label}
          </label>
        ))}
        <label className="check-row">
          <input type="checkbox" checked={draft.flip} data-testid="field-split-flip" onChange={(e) => update({ flip: e.target.checked })} />
          Flip the sides
        </label>
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Result</legend>
        <p className="field-hint" data-testid="split-summary">
          {draft.target === '' || !planeChosen ? 'Choose a body and a plane to see the result.' : splitSummary(draft, bodyName(doc, draft.target), planeName)}
        </p>
      </fieldset>
    </>
  );
}

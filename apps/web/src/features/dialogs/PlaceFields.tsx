// The fields of the Place dialog: what was clicked on the two parts, which of them moves, and how they sit together.

import { useEffect } from 'react';
import { ANGLE, LENGTH, type ModelDocument } from '@cad/document';
import type { envFromValues, FieldErrors } from '../../modelling/feature-forms';
import { nextClick, pairsOf, picksInUse, type Fit, type PlaceDraft } from '../../modelling/place-forms';
import type { TopoPick } from '../../model/selection';
import { FieldShell, ScalarField, bodyName } from './fields';

interface Props {
  readonly draft: PlaceDraft;
  readonly update: (p: Partial<PlaceDraft>) => void;
  readonly errors: FieldErrors;
  readonly doc: ModelDocument;
  readonly env: ReturnType<typeof envFromValues>;
  readonly fit: Fit;
  readonly picks: readonly TopoPick[];
  readonly setPicks: (picks: readonly TopoPick[]) => void;
  /** How many parts there are to fit together. */
  readonly parts: number;
  readonly editing: boolean;
  readonly resultShown: boolean;
  readonly onPickMore: () => void;
}

export function PlaceFields({ draft, update, errors, doc, env, fit, picks, setPicks, parts, editing, resultShown, onPickMore }: Props) {
  // The first click says which part moves. A new click takes the place of an older one that did the same.
  useEffect(() => {
    if (!editing && picks.length === 0 && draft.moves !== '') update({ moves: '' });
    else if (draft.moves === '' && picks[0]) update({ moves: picks[0].bodyId });
    else {
      const used = picksInUse(fit, picks);
      if (used.length < picks.length) setPicks(used);
    }
  });
  const bodies = [...new Set([...(draft.moves ? [draft.moves] : []), ...picks.map((p) => p.bodyId)])];
  const missing = nextClick(fit);
  const kept = draft.kept && (fit.flat.own || !draft.kept.touch) && (fit.round.own || !draft.kept.line) ? undefined : draft.kept;
  const touches = Boolean((fit.flat.own && fit.flat.other) || draft.kept?.touch);
  return (
    <>
      {parts < 2 ? <p className="field-note" data-testid="place-alone">This needs two parts, and there is only one.</p> : null}
      {errors.faces ? <p className="field-error" role="alert" data-testid="place-error">{errors.faces}</p>
        : missing && !(kept && picks.length === 0) ? <p className="field-hint" data-testid="place-next">{missing}</p> : null}
      {pairsOf(fit) > 0 ? <ul className="field-note" data-testid="place-does">
        {fit.flat.own && fit.flat.other ? <li>The two flat faces meet.</li> : null}
        {fit.round.own && fit.round.other ? <li>The two round faces share their middle line.</li> : null}
      </ul> : null}
      {resultShown && pairsOf(fit) === 1 ? <button type="button" className="link-button" data-testid="place-more" onClick={onPickMore}>{fit.flat.own ? 'Line up a hole or a rod too' : 'Bring two flat faces together too'}</button> : null}
      {kept ? (
        <p className="field-note">
          Part of this was written in the program with a plane, an axis or an edge. It stays unless you click faces for it.{' '}
          <button type="button" className="link-button" data-testid="place-drop-kept" onClick={() => update({ kept: {} })}>Leave it out</button>
        </p>
      ) : null}
      {!editing && bodies.length > 1 ? (
        <FieldShell id="place-moves" label="Part that moves">
          <select id="place-moves" className="dialog-input" value={draft.moves} data-testid="field-place-moves" onChange={(e) => update({ moves: e.target.value })}>
            {bodies.map((id) => <option key={id} value={id}>{bodyName(doc, id)}</option>)}
          </select>
        </FieldShell>
      ) : null}
      {touches ? <ScalarField label="Space between the faces" testId="field-place-gap" text={draft.gap} dim={LENGTH} env={env} error={errors.offset} onChange={(gap) => update({ gap })} /> : null}
      <ScalarField label="Turned by" testId="field-place-turn" text={draft.turn} dim={ANGLE} env={env} error={errors.angle} onChange={(turn) => update({ turn })} />
      <label className="check-row">
        <input type="checkbox" checked={draft.copy} data-testid="field-place-copy" onChange={(e) => update({ copy: e.target.checked })} />
        Leave it where it is, and put a copy there
      </label>
    </>
  );
}

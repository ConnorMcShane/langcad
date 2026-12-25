// The fields of the Cable dialog: how thick it is and how round it bends. Where it runs is clicked in the view.

import { LENGTH } from '@cad/document';
import type { envFromValues, FieldErrors } from '../../modelling/feature-forms';
import type { CableDraft } from '../../modelling/cable-forms';
import { ScalarField } from './fields';

interface Props {
  readonly draft: CableDraft;
  readonly update: (p: Partial<CableDraft>) => void;
  /** All that is wrong now. What to click next is said from the start; a wrong size only when `attempted`. */
  readonly errors: FieldErrors;
  readonly attempted: boolean;
  readonly env: ReturnType<typeof envFromValues>;
  readonly picked: number;
}

export function CableFields({ draft, update, errors, attempted, env, picked }: Props) {
  return (
    <>
      {errors.faces ? <p className={picked > 1 ? 'field-error' : 'field-hint'} role={picked > 1 ? 'alert' : undefined} data-testid="cable-next">{errors.faces}</p> : null}
      {draft.route && picked === 0 ? <p className="field-note">It keeps its way. Click two flat faces to run it between those.</p> : null}
      <ScalarField label="Thickness" testId="field-cable-diameter" text={draft.diameter} dim={LENGTH} env={env} error={attempted ? errors.diameter : undefined} onChange={(diameter) => update({ diameter })} />
      <ScalarField label="Radius of its bends" testId="field-cable-bend" mayBeEmpty text={draft.bend} dim={LENGTH} env={env} error={attempted ? errors.radius : undefined} onChange={(bend) => update({ bend })} />
      {draft.bend.trim() === '' ? <p className="field-note">Left empty, it is three times the thickness.</p> : null}
    </>
  );
}

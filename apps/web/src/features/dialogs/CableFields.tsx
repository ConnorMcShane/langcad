// The fields of the Cable dialog: how thick it is and how round it bends. Where it runs is clicked in the view.

import { LENGTH, type Id, type ModelDocument } from '@cad/document';
import type { envFromValues, FieldErrors } from '../../modelling/feature-forms';
import type { CableDraft } from '../../modelling/cable-forms';
import { bodyName, FieldShell, ScalarField } from './fields';

interface Props {
  readonly draft: CableDraft;
  readonly update: (p: Partial<CableDraft>) => void;
  /** All that is wrong now. What to click next is said from the start; a wrong size only when `attempted`. */
  readonly errors: FieldErrors;
  readonly attempted: boolean;
  readonly env: ReturnType<typeof envFromValues>;
  readonly picked: number;
  readonly doc: ModelDocument;
  /** The parts that can get room for a new cable. None when a stored one is changed. */
  readonly parts: readonly Id[];
}

const SIDES = [['Z', 'Groove, open above'], ['-Z', 'Groove, open below'], ['-Y', 'Groove, open in front'], ['Y', 'Groove, open at the back'], ['-X', 'Groove, open on the left'], ['X', 'Groove, open on the right'], ['', 'Round hole']] as const;

export function CableFields({ draft, update, errors, attempted, env, picked, doc, parts }: Props) {
  return (
    <>
      {errors.faces ? <p className={picked > 1 ? 'field-error' : 'field-hint'} role={picked > 1 ? 'alert' : undefined} data-testid="cable-next">{errors.faces}</p> : null}
      {draft.route && picked === 0 ? <p className="field-note">It keeps its way. Click two flat faces to run it between those.</p> : null}
      <ScalarField label="Thickness" testId="field-cable-diameter" text={draft.diameter} dim={LENGTH} env={env} error={attempted ? errors.diameter : undefined} onChange={(diameter) => update({ diameter })} />
      <ScalarField label="Radius of its bends" testId="field-cable-bend" mayBeEmpty text={draft.bend} dim={LENGTH} env={env} error={attempted ? errors.radius : undefined} onChange={(bend) => update({ bend })} />
      {draft.bend.trim() === '' ? <p className="field-note">Left empty, it is three times the thickness.</p> : null}
      {([['startPin', 'Starts at', 'Pico GP5'], ['endPin', 'Ends at', 'encoder A']] as const).map(([key, label, such]) => (
        <FieldShell key={key} id={`cable-${key}`} label={label} error={key === 'endPin' && attempted ? errors.subject : undefined}>
          <input id={`cable-${key}`} type="text" className="dialog-input" value={draft[key]} placeholder={`Such as ${such}`} data-testid={`field-cable-${key}`} onChange={(e) => update({ [key]: e.target.value })} />
        </FieldShell>
      ))}
      {parts.length > 0 ? (
        <FieldShell id="cable-room" label="Make room for it in">
          <select id="cable-room" className="dialog-input" value={draft.roomIn} data-testid="field-cable-room" onChange={(e) => update({ roomIn: e.target.value })}>
            <option value="">No part</option>
            {parts.map((id) => <option key={id} value={id}>{bodyName(doc, id)}</option>)}
          </select>
        </FieldShell>
      ) : null}
      {parts.length > 0 && draft.roomIn !== '' ? (
        <FieldShell id="cable-open" label="Shape of the room">
          <select id="cable-open" className="dialog-input" value={draft.open} data-testid="field-cable-open" onChange={(e) => update({ open: e.target.value as CableDraft['open'] })}>
            {SIDES.map(([side, words]) => <option key={side} value={side}>{words}</option>)}
          </select>
        </FieldShell>
      ) : null}
    </>
  );
}

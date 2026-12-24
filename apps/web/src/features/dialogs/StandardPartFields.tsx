// The fields of the Insert dialog: what to insert, its size, and the holes it goes into, which are clicked in the view.

import { useEffect } from 'react';
import { BALL_BEARINGS, LENGTH, METRIC_SETS, standardSizes, type ModelDocument, type ScrewHead } from '@cad/document';
import type { envFromValues, FieldErrors } from '../../modelling/feature-forms';
import { INSERT_PARTS, fitNote, insertName, oneEach, proposed, type InsertPart, type Seat, type StandardPartDraft } from '../../modelling/standard-part-forms';
import { FieldShell, ScalarField } from './fields';

interface Props {
  readonly draft: StandardPartDraft;
  readonly update: (p: Partial<StandardPartDraft>) => void;
  readonly errors: FieldErrors;
  readonly doc: ModelDocument;
  readonly env: ReturnType<typeof envFromValues>;
  readonly seats: readonly (Seat | null)[];
}

const mm = (x: number): string => `${Number(x.toFixed(2))} mm`;

export function StandardPartFields({ draft, update, errors, doc, env, seats }: Props) {
  const holes = oneEach(seats.filter((s) => s !== null));
  const first = holes[0];
  const next = proposed(draft, holes);
  // The size and the length follow the holes until the user chooses them.
  useEffect(() => {
    if (next.size !== draft.size || next.length !== draft.length) update({ size: next.size, length: next.length });
  });
  const note = first ? fitNote(draft, first) : null;
  const motor = draft.part === 'motor';
  const sizeText = (size: string): string => {
    const b = draft.part === 'bearing' ? BALL_BEARINGS[size] : undefined;
    return b ? `${size} (${b.bore} x ${b.outside} x ${b.width} mm)` : size;
  };
  return (
    <>
      {motor ? null : (
        <FieldShell id="insert-part" label="Part">
          <select
            id="insert-part"
            className="dialog-input"
            value={draft.part}
            data-testid="field-insert-part"
            onChange={(e) => {
              const part = e.target.value as InsertPart;
              const fits = standardSizes(part).includes(draft.size);
              // A name that the user typed stays.
              const named = draft.name === insertName(doc, draft.part) ? { name: insertName(doc, part) } : {};
              update({ part, ...named, autoSize: true, autoLength: true, ...(fits ? {} : { size: standardSizes(part)[0]! }), ...(part === 'screw' && draft.length === '' ? { length: '10 mm' } : {}) });
            }}
          >
            {INSERT_PARTS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </FieldShell>
      )}
      <FieldShell id="insert-size" label="Size" error={errors.size}>
        <select id="insert-size" className="dialog-input" value={draft.size} data-testid="field-insert-size" onChange={(e) => update({ size: e.target.value, autoSize: false })}>
          {standardSizes(draft.part).map((s) => <option key={s} value={s}>{sizeText(s)}</option>)}
        </select>
      </FieldShell>
      {draft.part === 'screw' ? (
        <>
          <FieldShell id="insert-head" label="Head">
            <select id="insert-head" className="dialog-input" value={draft.head} data-testid="field-insert-head" onChange={(e) => update({ head: e.target.value as ScrewHead })}>
              <option value="socket">Socket</option>
              <option value="hex">Hex</option>
              <option value="countersunk">Countersunk</option>
            </select>
          </FieldShell>
          <ScalarField label="Length" testId="field-insert-length" text={draft.length} dim={LENGTH} env={env} error={errors.length} onChange={(length) => update({ length, autoLength: false })} />
        </>
      ) : null}

      <fieldset className="dialog-fieldset">
        <legend>Holes <span className="muted" data-testid="insert-count">({holes.length} picked)</span></legend>
        {holes.length === 0 ? (
          <p className="field-hint">{draft.stored ? 'It stays where it is. Click the wall of a hole to move it there.' : 'Click the wall of each hole in the view. Click it again to take it out.'}</p>
        ) : (
          <>
            <ul className="pick-list" aria-label="Picked holes" data-testid="insert-holes">
              {holes.map((h, i) => <li key={i} className="pick-item"><span>{`${mm(h.diameter)} wide, ${mm(h.high[h.axis] - h.low[h.axis])} deep`}</span></li>)}
            </ul>
            <label className="check-row">
              <input type="checkbox" checked={draft.otherEnd} data-testid="field-insert-other-end" onChange={(e) => update({ otherEnd: e.target.checked })} />
              On the other end of the hole
            </label>
          </>
        )}
        {errors.faces ? <p className="field-error" role="alert" data-testid="insert-holes-error">{errors.faces}</p> : null}
        {note ? <p className="field-note" data-testid="insert-note">{note}</p> : null}
        {draft.part === 'nut' && METRIC_SETS[draft.size] ? <p className="field-note">{`A pocket for it is ${mm(METRIC_SETS[draft.size]!.nut.across)} across the flats, and a little more.`}</p> : null}
      </fieldset>
    </>
  );
}

// The fields of the Text dialog: what it says, and how the letters stand on the face that is clicked.

import { useEffect, useRef } from 'react';
import { ANGLE, LENGTH } from '@cad/document';
import type { envFromValues, FieldErrors } from '../../modelling/feature-forms';
import type { TextDraft } from '../../modelling/text-forms';
import { FieldShell, ScalarField } from './fields';

interface Props {
  readonly draft: TextDraft;
  readonly update: (p: Partial<TextDraft>) => void;
  /** All that is wrong now. What to click is said from the start; the rest only when `attempted`. */
  readonly errors: FieldErrors;
  readonly attempted: boolean;
  readonly env: ReturnType<typeof envFromValues>;
  /** How many faces are clicked: after a click the words can be typed at once. */
  readonly faced: number;
  /** How high the capitals are when no height is given. */
  readonly fits: number | undefined;
}

export function LettersFields({ draft, update, errors, attempted, env, faced, fits }: Props) {
  const words = useRef<HTMLInputElement>(null);
  useEffect(() => words.current?.focus(), [faced]);
  const wrong = (field: keyof FieldErrors): string | undefined => (attempted ? errors[field] : undefined);
  return (
    <>
      {errors.faces ? <p className={attempted ? 'field-error' : 'field-hint'} role={attempted ? 'alert' : undefined} data-testid="text-next">{errors.faces}</p> : null}
      <FieldShell id="letters-words" label="Text" error={wrong('subject')}>
        <input id="letters-words" type="text" className="dialog-input" ref={words} value={draft.words} data-testid="field-text-words" onChange={(e) => update({ words: e.target.value })} />
      </FieldShell>
      <FieldShell id="letters-how" label="The letters">
        <select id="letters-how" className="dialog-input" value={draft.how} data-testid="field-text-how" onChange={(e) => update({ how: e.target.value as TextDraft['how'] })}>
          <option value="join">Stand out of the face</option>
          <option value="cut">Are cut into the face</option>
        </select>
      </FieldShell>
      <ScalarField label="Height of a capital" testId="field-text-height" mayBeEmpty text={draft.height} dim={LENGTH} env={env} error={wrong('size')} onChange={(height) => update({ height })} />
      {draft.height.trim() === '' ? <p className="field-note" data-testid="text-fits">{fits === undefined ? 'Left empty, it fits the face.' : `Left empty, it fits the face: ${fits} mm.`}</p> : null}
      <ScalarField label={draft.how === 'cut' ? 'How deep' : 'How far out'} testId="field-text-depth" text={draft.depth} dim={LENGTH} env={env} error={wrong('depth')} onChange={(depth) => update({ depth })} />
      <ScalarField label="To the right" testId="field-text-right" text={draft.right} dim={LENGTH} env={env} error={wrong('offset')} onChange={(right) => update({ right })} />
      <ScalarField label="Up" testId="field-text-up" text={draft.up} dim={LENGTH} env={env} error={wrong('distance2')} onChange={(up) => update({ up })} />
      <ScalarField label="Turn" testId="field-text-turn" text={draft.turn} dim={ANGLE} env={env} error={wrong('angle')} onChange={(turn) => update({ turn })} />
      <p className="field-note">Measured from the middle of the face.</p>
    </>
  );
}

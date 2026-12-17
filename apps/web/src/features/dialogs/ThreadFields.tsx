// The fields of a Thread dialog (P7-03): the body, the cylinder (a round face clicked in the view, or a hole in the list), an
// ISO metric size (a list; a size that does not fit the cylinder says so, with a button that takes the size that fits), the
// length (or the whole hole), the hand, the clearance, and the representation: drawn (the solid stays, a helix line is shown)
// or real (the groove is cut when OK is pressed). A real thread proposes a clearance for 3D printing, in words.

import type { ModelDocument } from '@cad/document';
import { ISO_METRIC_THREADS } from '@cad/document';
import { clearanceNote, fitProblem, proposedClearance, sizeOf, targetOf, threadSummary, type ThreadDraft, type ThreadRepresentation } from '../../modelling/thread-forms';
import type { FieldErrors } from '../../modelling/feature-forms';
import type { envFromValues } from '../../modelling/feature-forms';

type Env = ReturnType<typeof envFromValues>;
import { LENGTH } from '@cad/document';
import { ScalarField, bodyName } from './fields';

interface ThreadProps {
  readonly draft: ThreadDraft;
  readonly update: (p: Partial<ThreadDraft>) => void;
  readonly errors: FieldErrors;
  readonly doc: ModelDocument;
  readonly env: Env;
  /** A face picked in the view, named for the note; null when none is picked. */
  readonly faceLabel: string | null;
  /** The diameter of the chosen cylinder (mm), when known: a face's, or a hole's. */
  readonly diameter: number | undefined;
  /** The holes in the feature list, to choose from. */
  readonly holes: readonly { readonly id: string; readonly name: string; readonly point: string }[];
}

export function ThreadFields({ draft, update, errors, doc, env, faceLabel, diameter, holes }: ThreadProps) {
  const size = sizeOf(draft);
  const isHole = draft.subject?.kind === 'hole';
  const type: 'external' | 'internal' = isHole ? 'internal' : 'external';
  const clearance = Number.parseFloat(draft.clearance);
  const fit = size && diameter !== undefined && Number.isFinite(clearance) ? fitProblem(size, diameter, type, clearance) : null;

  const chooseRepresentation = (r: ThreadRepresentation) => {
    const nominal = size?.nominal ?? 6;
    // The proposed clearance follows the representation until the user types another value.
    update({ representation: r, clearance: proposedClearance(r, nominal) });
  };

  return (
    <>
      <fieldset className="dialog-fieldset">
        <legend>Cylinder</legend>
        <p className="field-hint">Click a round face of the rod in the view, or choose a hole in the list. A rod is external; a hole is internal.</p>
        <p className="field-value" data-testid="thread-subject">
          {faceLabel ?? (draft.subject?.kind === 'hole' ? `Hole ${holes.find((h) => h.id === (draft.subject as { featureId: string }).featureId)?.name ?? ''}` : draft.subject?.kind === 'face' ? 'The face it was made on' : 'Nothing picked yet')}
        </p>
        {holes.length > 0 ? (
          <div className="dialog-row">
            {holes.map((h) => (
              <button
                key={h.id}
                type="button"
                className="btn"
                aria-pressed={draft.subject?.kind === 'hole' && draft.subject.featureId === h.id}
                data-testid={`thread-hole-${h.id}`}
                onClick={() => update({ subject: { kind: 'hole', featureId: h.id, point: h.point } })}
              >
                {h.name}
              </button>
            ))}
          </div>
        ) : null}
        <p className="field-hint" data-testid="thread-type">{isHole ? 'Internal thread (in a hole).' : 'External thread (on a rod).'}</p>
        {errors.subject ? <p className="field-error" role="alert" data-testid="thread-subject-error">{errors.subject}</p> : null}
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Size</legend>
        <label className="dialog-label" htmlFor="thread-size">Size</label>
        <select id="thread-size" className="dialog-input" value={draft.size} data-testid="field-thread-size" onChange={(e) => update({ size: e.target.value })}>
          {ISO_METRIC_THREADS.map((t) => (
            <option key={t.designation} value={t.designation}>
              {`${t.designation} (pitch ${t.pitch} mm, ${t.series})`}
            </option>
          ))}
        </select>
        {errors.size || fit ? (
          <p className="field-error" role="alert" data-testid="thread-size-error">
            {errors.size ?? fit?.message}
          </p>
        ) : null}
        {fit?.take ? (
          <button type="button" className="btn" data-testid="thread-take-fit" onClick={() => update({ size: fit.take!.designation })}>
            {`Take ${fit.take.designation}`}
          </button>
        ) : null}
        {size ? <p className="field-note">{`Nominal ${size.nominal} mm, pitch ${size.pitch} mm.`}</p> : null}
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Length and hand</legend>
        {isHole ? (
          <label className="check-row">
            <input type="checkbox" checked={draft.full} data-testid="field-thread-full" onChange={(e) => update({ full: e.target.checked })} />
            The whole hole, to its depth
          </label>
        ) : null}
        {!draft.full ? (
          <ScalarField label="Length" testId="field-thread-length" text={draft.length} dim={LENGTH} env={env} error={errors.length} onChange={(v) => update({ length: v })} />
        ) : null}
        <label className="dialog-label" htmlFor="thread-hand">Hand</label>
        <select id="thread-hand" className="dialog-input" value={draft.hand} data-testid="field-thread-hand" onChange={(e) => update({ hand: e.target.value as ThreadDraft['hand'] })}>
          <option value="right">Right-handed</option>
          <option value="left">Left-handed</option>
        </select>
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Representation</legend>
        <label className="check-row">
          <input type="radio" name="thread-representation" checked={draft.representation === 'drawn'} onChange={() => chooseRepresentation('drawn')} data-testid="field-thread-drawn" />
          Drawn: the solid stays as it is, and the thread is shown as a helix line
        </label>
        <label className="check-row">
          <input type="radio" name="thread-representation" checked={draft.representation === 'real'} onChange={() => chooseRepresentation('real')} data-testid="field-thread-real" />
          Real: the groove is cut into the solid (takes a few seconds on OK)
        </label>
        <ScalarField label="Clearance" testId="field-thread-clearance" text={draft.clearance} dim={LENGTH} env={env} error={errors.clearance} onChange={(v) => update({ clearance: v })} />
        <p className="field-note" data-testid="thread-clearance-note">{clearanceNote(draft.representation, draft.clearance)}</p>
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Result</legend>
        <p className="field-hint" data-testid="thread-summary">
          {targetOf(draft, doc) === '' ? 'Pick a cylinder to see the result.' : threadSummary(draft, bodyName(doc, targetOf(draft, doc)))}
        </p>
      </fieldset>
    </>
  );
}

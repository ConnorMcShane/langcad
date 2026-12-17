// The fields of the Helix dialog (P7-02): the axis (X, Y or Z through the origin), the radius, the pitch, the size as turns or a
// height, the hand, and an optional end radius that makes the helix conical. A helix makes no body; a sweep takes it as the
// path. A helix that starts on a circular edge keeps that start: its radius and axis come from the edge.

import { DIMENSIONLESS, LENGTH } from '@cad/document';
import type { HelixDraft, HelixSizeKind } from '../../modelling/helix-forms';
import { envFromValues, type FieldErrors } from '../../modelling/feature-forms';
import { FieldShell, ScalarField } from './fields';

interface HelixFieldsProps {
  readonly draft: HelixDraft;
  readonly update: (p: Partial<HelixDraft>) => void;
  readonly errors: FieldErrors;
  readonly env: ReturnType<typeof envFromValues>;
  /** A helix starts on a circular edge picked in the view (P7-02b): the view's edge pick is on while `edgePicking` is set. */
  readonly edgePicking?: boolean;
  readonly onPickEdge?: () => void;
  readonly onCancelEdge?: () => void;
  readonly onClearEdge?: () => void;
}

const AXES: HelixDraft['axis'][] = ['X', 'Y', 'Z'];

export function HelixFields({ draft, update, errors, env, edgePicking = false, onPickEdge, onCancelEdge, onClearEdge }: HelixFieldsProps) {
  const sizeIsTurns = draft.sizeKind === 'turns';
  const onEdge = draft.startEdge !== undefined;
  return (
    <>
      <fieldset className="dialog-fieldset">
        <legend>Start</legend>
        {onEdge ? (
          <>
            <p className="field-note" data-testid="helix-edge-note">
              This helix starts on the circular edge stored in it. Its radius and axis come from that edge.
            </p>
            {onClearEdge ? (
              <button type="button" className="btn btn-quiet" data-testid="helix-use-axis" onClick={onClearEdge}>
                Start from an axis and radius instead
              </button>
            ) : null}
          </>
        ) : edgePicking ? (
          <>
            <p className="field-hint" data-testid="helix-edge-hint">
              Click a circular edge of a body in the view. Its centre, axis and radius become the helix start.
            </p>
            {onCancelEdge ? (
              <button type="button" className="btn btn-quiet" onClick={onCancelEdge}>
                Stop picking
              </button>
            ) : null}
          </>
        ) : (
          <>
            <FieldShell id="field-axis" label="Axis (through the origin)" error={errors.radius}>
              <select id="field-axis" className="dialog-input" value={draft.axis} data-testid="field-axis" onChange={(e) => update({ axis: e.target.value as HelixDraft['axis'] })}>
                {AXES.map((a) => (
                  <option key={a} value={a}>
                    {a} axis
                  </option>
                ))}
              </select>
            </FieldShell>
            <ScalarField label="Radius" testId="field-radius" text={draft.radius} dim={LENGTH} env={env} error={errors.radius} onChange={(v) => update({ radius: v })} />
            {onPickEdge ? (
              <button type="button" className="btn btn-quiet" data-testid="helix-pick-edge" onClick={onPickEdge}>
                Start on a circular edge in the view
              </button>
            ) : null}
          </>
        )}
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Winding</legend>
        <ScalarField label="Pitch" testId="field-pitch" text={draft.pitch} dim={LENGTH} env={env} error={errors.pitch} onChange={(v) => update({ pitch: v })} />
        <div className="op-row" role="radiogroup" aria-label="Size by">
          {(['turns', 'height'] as HelixSizeKind[]).map((k) => (
            <label key={k} className={`op-choice ${draft.sizeKind === k ? 'is-selected' : ''}`}>
              <input type="radio" name="helix-size" value={k} checked={draft.sizeKind === k} data-testid={`helix-size-${k}`} onChange={() => update({ sizeKind: k, size: k === 'turns' ? '3' : '12 mm' })} />
              {k === 'turns' ? 'Turns' : 'Height'}
            </label>
          ))}
        </div>
        {sizeIsTurns ? (
          <ScalarField label="Turns" testId="field-size" text={draft.size} dim={DIMENSIONLESS} env={env} error={errors.turns} onChange={(v) => update({ size: v })} />
        ) : (
          <ScalarField label="Height" testId="field-size" text={draft.size} dim={LENGTH} env={env} error={errors.height} onChange={(v) => update({ size: v })} />
        )}
        <FieldShell id="field-hand" label="Hand">
          <select id="field-hand" className="dialog-input" value={draft.hand} data-testid="field-hand" onChange={(e) => update({ hand: e.target.value as HelixDraft['hand'] })}>
            <option value="right">Right-hand</option>
            <option value="left">Left-hand</option>
          </select>
        </FieldShell>
      </fieldset>

      <fieldset className="dialog-fieldset">
        <legend>Shape</legend>
        <label className="check-row">
          <input type="checkbox" checked={draft.conical} data-testid="helix-conical" onChange={(e) => update({ conical: e.target.checked })} />
          <span>Conical: narrow or widen to an end radius</span>
        </label>
        {draft.conical ? <ScalarField label="End radius" testId="field-end-radius" text={draft.endRadius} dim={LENGTH} env={env} error={errors.endRadius} onChange={(v) => update({ endRadius: v })} /> : null}
      </fieldset>

      <p className="field-note">A helix makes no body. A sweep can follow it as its path.</p>
    </>
  );
}

// The Part section of the feature panel: load the sample part, change its depth, and say what state the model is in.
// It is deliberately small. The feature tree and the parameter table are the next mission. The controls call the
// modelling controller only, so the UI never touches the document, the kernel or the solver directly.

import { useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { SAMPLE_PARAMETERS } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import type { ModellingState } from '../../modelling/modelling-controller';

const MM = /^\s*(-?\d+(?:\.\d+)?)\s*mm\s*$/;

/** The depth as a plain number of mm, when its expression is a plain length in mm. */
export function depthMm(expr: string | undefined): string {
  if (expr === undefined) return '';
  const m = MM.exec(expr);
  return m ? m[1]! : expr;
}

/** The status line: what the model is doing, and what the user can rely on. */
export function statusText(s: Pick<ModellingState, 'busy' | 'status' | 'error' | 'bodies' | 'kernelRestarts'>): string {
  const restarts = s.kernelRestarts > 0 ? ` The kernel was restarted ${s.kernelRestarts} time${s.kernelRestarts === 1 ? '' : 's'}.` : '';
  if (s.busy) return `Regenerating.${restarts}`;
  if (s.status === 'empty') return 'Empty part. Load the sample part to start.';
  if (s.status === 'failed') {
    const why = s.error ? s.error.message : 'a feature failed';
    return `Failed: ${why}. The last valid model is still shown.${restarts}`;
  }
  const n = Object.keys(s.bodies).length;
  return `${n} ${n === 1 ? 'body' : 'bodies'} shown. All features built.${restarts}`;
}

export function PartControls() {
  const document = useStore(modelling.store, (s) => s.document);
  const busy = useStore(modelling.store, (s) => s.busy);
  const status = useStore(modelling.store, (s) => s.status);
  const error = useStore(modelling.store, (s) => s.error);
  const bodies = useStore(modelling.store, (s) => s.bodies);
  const kernelRestarts = useStore(modelling.store, (s) => s.kernelRestarts);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);

  const depth = document.parameters.find((p) => p.name === SAMPLE_PARAMETERS.depth);
  const current = depthMm(depth?.expr);
  const shown = draft ?? current;
  const empty = document.features.length === 0;

  const commit = async () => {
    if (draft === null) return;
    const value = Number(draft);
    if (!Number.isFinite(value) || value <= 0 || value > 1000) {
      setInvalid('Enter a depth between 0 and 1000 mm.');
      return;
    }
    setInvalid(null);
    setDraft(null);
    await modelling.setParameter(SAMPLE_PARAMETERS.depth, `${value} mm`);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') void commit();
    if (e.key === 'Escape') {
      setDraft(null);
      setInvalid(null);
    }
  };

  return (
    <section className="part-controls" aria-label="Part">
      <div className="section-title">Part</div>
      <div className="part-row">
        <button type="button" className="btn" data-testid="sample-part" disabled={!empty || busy} onClick={() => void modelling.loadSample()}>
          Sample part
        </button>
      </div>
      {depth ? (
        <label className="part-field">
          <span>Depth (mm)</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step={1}
            value={shown}
            data-testid="depth-input"
            aria-invalid={invalid !== null}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onBlur={() => void commit()}
          />
        </label>
      ) : null}
      {invalid ? (
        <p className="part-error" role="alert">
          {invalid}
        </p>
      ) : null}
      <p className="part-status" role="status" data-testid="part-status" data-status={status}>
        {statusText({ busy, status, error, bodies, kernelRestarts })}
      </p>
    </section>
  );
}

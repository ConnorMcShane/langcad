// The Part section of the feature panel: load the sample part, set its depth, and say what state the model is in.
// It is deliberately small. Parsing, units and limits live in the modelling layer (length-input.ts); this component
// only passes text to the controller and shows what it reports.

import { useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { SAMPLE_PARAMETERS } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { lengthText } from '../../modelling/length-input';
import type { ModellingState } from '../../modelling/modelling-controller';

/** The status line: what the model is doing, and what the user can rely on. */
export function statusText(s: Pick<ModellingState, 'busy' | 'status' | 'error' | 'bodies' | 'kernelRestarts' | 'document'>): string {
  const restarts = s.kernelRestarts > 0 ? ` The kernel was restarted ${s.kernelRestarts} time${s.kernelRestarts === 1 ? '' : 's'}.` : '';
  if (s.busy) return `Regenerating.${restarts}`;
  if (s.status === 'empty') return 'Empty part. Load the sample part to start.';
  if (s.status === 'failed') {
    const why = s.error && s.error.source !== 'input' ? s.error.message : 'a feature failed';
    const cause = s.error?.likelyCause ? ` Likely cause: ${s.error.likelyCause}` : '';
    return `Failed: ${why}.${cause} The last valid model is still shown.${restarts}`;
  }
  const n = Object.keys(s.bodies).length;
  const sketches = s.document.features.some((f) => f.kind === 'sketch')
    ? ' Sketches are solved from their constraints; a sketch that cannot be solved is reported as a failure.'
    : '';
  return `${n} ${n === 1 ? 'body' : 'bodies'} shown. All features built.${sketches}${restarts}`;
}

export function PartControls() {
  const document = useStore(modelling.store, (s) => s.document);
  const busy = useStore(modelling.store, (s) => s.busy);
  const status = useStore(modelling.store, (s) => s.status);
  const error = useStore(modelling.store, (s) => s.error);
  const bodies = useStore(modelling.store, (s) => s.bodies);
  const kernelRestarts = useStore(modelling.store, (s) => s.kernelRestarts);
  /** The text being typed. null when the field shows the model's depth. A refused entry stays here, so it can be fixed. */
  const [draft, setDraft] = useState<string | null>(null);
  /** The same for the width, which drives a dimension of the block's sketch. */
  const [widthDraft, setWidthDraft] = useState<string | null>(null);

  const depth = document.parameters.find((p) => p.name === SAMPLE_PARAMETERS.depth);
  const width = document.parameters.find((p) => p.name === SAMPLE_PARAMETERS.width);
  const shown = draft ?? (depth ? lengthText(depth.expr) : '');
  const shownWidth = widthDraft ?? (width ? lengthText(width.expr) : '');
  const refused = error?.source === 'input' ? error.message : null;
  const empty = document.features.length === 0;

  const commit = async () => {
    if (draft === null) return;
    const ok = await modelling.setLengthParameter(SAMPLE_PARAMETERS.depth, draft);
    if (ok) setDraft(null);
  };

  const commitWidth = async () => {
    if (widthDraft === null) return;
    const ok = await modelling.setLengthParameter(SAMPLE_PARAMETERS.width, widthDraft);
    if (ok) setWidthDraft(null);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') void commit();
    if (e.key === 'Escape') setDraft(null);
  };

  const onWidthKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') void commitWidth();
    if (e.key === 'Escape') setWidthDraft(null);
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
            type="text"
            inputMode="decimal"
            value={shown}
            data-testid="depth-input"
            aria-invalid={refused !== null}
            aria-describedby={refused ? 'depth-error' : undefined}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onBlur={() => void commit()}
          />
        </label>
      ) : null}
      {width ? (
        <label className="part-field">
          <span>Width (mm)</span>
          <input
            type="text"
            inputMode="decimal"
            value={shownWidth}
            data-testid="width-input"
            aria-invalid={refused !== null}
            onChange={(e) => setWidthDraft(e.target.value)}
            onKeyDown={onWidthKey}
            onBlur={() => void commitWidth()}
          />
        </label>
      ) : null}
      {refused ? (
        <p className="part-error" role="alert" id="depth-error" data-testid="depth-error">
          {refused}
        </p>
      ) : null}
      <p className="part-status" role="status" data-testid="part-status" data-status={status}>
        {statusText({ busy, status, error, bodies, kernelRestarts, document })}
      </p>
    </section>
  );
}

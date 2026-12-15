// The top of the feature panel: the sample part (while the document is empty) and one line on what the model is doing.
// Parsing, units and limits live in the modelling layer; this component passes requests on and shows what comes back.

import { useStore } from 'zustand';
import { modelling } from '../../modelling/runtime';
import type { ModellingState } from '../../modelling/modelling-controller';

/** The status line: what the model is doing, and what the user can rely on. Plain words only. */
export function statusText(s: Pick<ModellingState, 'busy' | 'status' | 'error' | 'bodies' | 'kernelRestarts' | 'document'>): string {
  const restarts = s.kernelRestarts > 0 ? ` The kernel was restarted ${s.kernelRestarts} time${s.kernelRestarts === 1 ? '' : 's'}.` : '';
  if (s.busy) return `Rebuilding.${restarts}`;
  if (s.status === 'empty') return 'Empty part. Load the sample part to start.';
  if (s.status === 'failed') {
    const why = s.error && s.error.source !== 'input' ? s.error.message : 'a feature failed';
    const cause = s.error?.likelyCause ? ` Likely cause: ${s.error.likelyCause}` : '';
    return `Failed: ${why}.${cause} The last valid model is still shown.${restarts}`;
  }
  const n = Object.keys(s.bodies).length;
  const sketches = s.document.features.some((f) => f.kind === 'sketch') ? ' Sketches are solved from their constraints; a sketch that cannot be solved is reported as a failure.' : '';
  return `${n} ${n === 1 ? 'body' : 'bodies'} shown. All features built.${sketches}${restarts}`;
}

export function PartControls() {
  const document = useStore(modelling.store, (s) => s.document);
  const busy = useStore(modelling.store, (s) => s.busy);
  const status = useStore(modelling.store, (s) => s.status);
  const error = useStore(modelling.store, (s) => s.error);
  const bodies = useStore(modelling.store, (s) => s.bodies);
  const kernelRestarts = useStore(modelling.store, (s) => s.kernelRestarts);
  const empty = document.features.length === 0;

  return (
    <section className="part-controls" aria-label="Part">
      {empty ? (
        <div className="part-row">
          <button type="button" className="btn" data-testid="sample-part" disabled={busy} onClick={() => void modelling.loadSample()}>
            Sample part
          </button>
        </div>
      ) : null}
      <p className="part-status" role="status" data-testid="part-status" data-status={status}>
        {statusText({ busy, status, error, bodies, kernelRestarts, document })}
      </p>
    </section>
  );
}

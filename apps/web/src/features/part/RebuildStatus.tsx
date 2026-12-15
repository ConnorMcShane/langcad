// The rebuild line at the top of the left panel. A rebuild that runs longer than a second offers Cancel, which stops the
// kernel at once and keeps the last completed model. After a cancel it offers Rebuild, which builds the document again.

import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { modelling } from '../../modelling/runtime';

/** Shown after this many milliseconds of rebuilding. Shorter rebuilds never show the button. */
export const CANCEL_AFTER_MS = 1000;

export function RebuildStatus() {
  const busy = useStore(modelling.store, (s) => s.busy);
  const busySince = useStore(modelling.store, (s) => s.busySince);
  const cancelled = useStore(modelling.store, (s) => s.rebuildCancelled);
  const [now, setNow] = useState(() => Date.now());

  // The clock only runs while a rebuild is in progress, so an idle app does no work.
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [busy]);

  if (busy && busySince !== null) {
    const elapsed = now - busySince;
    if (elapsed < CANCEL_AFTER_MS) return <p className="rebuild-status" role="status" data-testid="rebuild-status" />;
    return (
      <div className="rebuild-banner" role="status" data-testid="rebuild-status">
        <span>Rebuilding for {Math.round(elapsed / 1000)} s.</span>
        <button type="button" className="btn btn-danger" data-testid="cancel-rebuild" onClick={() => modelling.cancelRebuild()}>
          Cancel rebuild
        </button>
      </div>
    );
  }
  if (cancelled) {
    return (
      <div className="rebuild-banner is-cancelled" role="status" data-testid="rebuild-status">
        <span>Rebuild cancelled. The model shows its last completed build.</span>
        <button type="button" className="btn" data-testid="rebuild-button" onClick={() => void modelling.rebuild()}>
          Rebuild
        </button>
      </div>
    );
  }
  return null;
}

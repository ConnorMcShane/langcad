// One short line under the filter, and only when it matters: an empty part, a failed rebuild, or a kernel restart.
// The long status sentences of the earlier panel are gone; a failed feature says why in its own row.

import { useStore } from 'zustand';
import { modelling } from '../../modelling/runtime';

export function PartStatus() {
  const status = useStore(modelling.store, (s) => s.status);
  const restarts = useStore(modelling.store, (s) => s.kernelRestarts);
  const busy = useStore(modelling.store, (s) => s.busy);
  if (busy) return null;
  const parts: string[] = [];
  if (status === 'empty') parts.push('Empty part.');
  if (status === 'failed') parts.push('Rebuild failed. The last valid model is shown.');
  if (restarts > 0) parts.push(`The kernel was restarted ${restarts} time${restarts === 1 ? '' : 's'}.`);
  if (parts.length === 0) return null;
  return (
    <p className="part-status" role="status" data-testid="part-status" data-status={status}>
      {parts.join(' ')}
    </p>
  );
}

// One short line under the filter, and only when it matters: an empty part, a failed rebuild, or a kernel restart.
// The long status sentences of the earlier panel are gone; a failed feature says why in its own row.

import { useStore } from 'zustand';
import { modelling } from '../../modelling/runtime';

export interface PartStatusInput {
  readonly status: string;
  readonly kernelRestarts: number;
  readonly busy: boolean;
}

/** The words for the status line: none when nothing needs saying. Pure, so it can be tested without the panel. */
export function partStatusLines({ status, kernelRestarts, busy }: PartStatusInput): string[] {
  if (busy) return [];
  const parts: string[] = [];
  if (status === 'empty') parts.push('Empty part.');
  if (status === 'failed') parts.push('Rebuild failed. The last valid model is shown.');
  if (kernelRestarts > 0) parts.push(`The kernel was restarted ${kernelRestarts} time${kernelRestarts === 1 ? '' : 's'}.`);
  return parts;
}

export function PartStatus() {
  const status = useStore(modelling.store, (s) => s.status);
  const restarts = useStore(modelling.store, (s) => s.kernelRestarts);
  const busy = useStore(modelling.store, (s) => s.busy);
  const parts = partStatusLines({ status, kernelRestarts: restarts, busy });
  if (parts.length === 0) return null;
  return (
    <p className="part-status" role="status" data-testid="part-status" data-status={status}>
      {parts.join(' ')}
    </p>
  );
}

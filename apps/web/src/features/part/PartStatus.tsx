// One short line under the filter, and only when it matters: an empty part, a failed rebuild, or a kernel restart.
// The long status sentences of the earlier panel are gone; a failed feature says why in its own row.

import { useStore } from 'zustand';
import { modelling } from '../../modelling/runtime';
import { partIsRebuilding } from '../../modelling/part-rebuilding';
import { bodyCatalog } from '../../viewport/body-catalog';

export interface PartStatusInput {
  readonly status: string;
  readonly kernelRestarts: number;
  readonly busy: boolean;
  /** True while a saved part is being built again: it is not empty, it is not built yet. */
  readonly rebuilding?: boolean;
}

/** The words for the status line: none when nothing needs saying. Pure, so it can be tested without the panel. */
export function partStatusLines({ status, kernelRestarts, busy, rebuilding = false }: PartStatusInput): string[] {
  if (busy) return [];
  const parts: string[] = [];
  if (rebuilding) parts.push('Rebuilding the part.');
  else if (status === 'empty') parts.push('Empty part.');
  if (status === 'failed') parts.push('Rebuild failed. The last valid model is shown.');
  if (kernelRestarts > 0) parts.push(`The part of the app that builds shapes was restarted ${kernelRestarts} time${kernelRestarts === 1 ? '' : 's'}.`);
  return parts;
}

export function PartStatus() {
  const status = useStore(modelling.store, (s) => s.status);
  const restarts = useStore(modelling.store, (s) => s.kernelRestarts);
  const busy = useStore(modelling.store, (s) => s.busy);
  const shown = useStore(bodyCatalog, (c) => Object.keys(c.bodies).length > 0);
  const rebuilding = useStore(modelling.store, (s) => partIsRebuilding(s, shown));
  const parts = partStatusLines({ status, kernelRestarts: restarts, busy, rebuilding });
  if (parts.length === 0) return null;
  return (
    <p className="part-status" role="status" data-testid="part-status" data-status={status}>
      {parts.join(' ')}
    </p>
  );
}

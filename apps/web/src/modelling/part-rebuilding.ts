// Whether a part is being built again: its document has features that no run has reported a state for yet. This is the
// case right after a saved part opens, before the first run finishes. Until then the part is not known to be empty.

import type { ModellingState } from './modelling-controller';

export function partIsRebuilding(s: Pick<ModellingState, 'document' | 'features'>): boolean {
  return s.document.features.length > Object.keys(s.features).length;
}

// Whether a part is being built again. Three stages count, until the view shows the bodies of the run:
// its document has features that no run has reported a state for yet (right after a saved part opens); the run has
// reported its bodies but they are not on screen yet; or a run is in flight and a feature that makes a solid has
// reported ok, so its bodies are still being tessellated. A part with no solid-making feature is known to be empty.

import type { ModellingState } from './modelling-controller';

const SOLID_FREE_KINDS = new Set(['sketch', 'referencePlane', 'unknown']);

export function partIsRebuilding(s: Pick<ModellingState, 'document' | 'features' | 'bodies' | 'busy'>, bodiesShown = true): boolean {
  if (s.document.features.length > Object.keys(s.features).length) return true;
  if (bodiesShown) return false;
  if (Object.keys(s.bodies).length > 0) return true;
  return s.busy && s.document.features.some((f) => !SOLID_FREE_KINDS.has(f.kind) && s.features[f.id]?.state === 'ok');
}

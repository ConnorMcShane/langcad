// Modelling commands for mechanical features (holes now; patterns and mirror follow). Each checks what it can check
// without the geometry, then adds the feature through addFeature, so the UI and the AI share one path. The geometry
// itself is checked when the document regenerates, and failures are reported there in plain words.

import { EditError } from '../core/diagnostics';
import type { Feature, HoleFeature, Id, ModelDocument } from '../schema/types';
import { addFeature } from './commands';

function featureOf(doc: ModelDocument, id: Id): Feature | undefined {
  return doc.features.find((f) => f.id === id);
}

/** Checks the sketch and the points of a hole. Each point must be a point entity of that sketch. */
function checkHolePlacement(doc: ModelDocument, hole: HoleFeature): void {
  if (hole.sketchId === undefined || hole.points === undefined) {
    throw new EditError('NO_PLACEMENT', `hole ${hole.id} needs a sketch and points`);
  }
  if (hole.points.length === 0) throw new EditError('NO_POINTS', `hole ${hole.id} needs at least one point`);
  const sketch = featureOf(doc, hole.sketchId);
  if (!sketch || sketch.kind !== 'sketch') throw new EditError('NOT_A_SKETCH', `${hole.sketchId} is not a sketch`);
  for (const id of hole.points) {
    const entity = sketch.entities.find((e) => e.id === id);
    if (!entity || entity.kind !== 'point') throw new EditError('NOT_A_POINT', `${id} is not a point of sketch ${sketch.id}`);
  }
}

/** Adds a hole. The target body must come from an earlier feature, and the sketch must come before the hole. */
export function addHole(doc: ModelDocument, hole: HoleFeature, index?: number): ModelDocument {
  checkHolePlacement(doc, hole);
  if (!featureOf(doc, hole.target)) throw new EditError('NO_SUCH_BODY', `no body ${hole.target}`);
  return addFeature(doc, hole, index);
}

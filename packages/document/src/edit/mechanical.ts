// Modelling commands for mechanical features (holes now; patterns and mirror follow). Each checks what it can check
// without the geometry, then adds the feature through addFeature, so the UI and the AI share one path. The geometry
// itself is checked when the document regenerates, and failures are reported there in plain words.

import { EditError } from '../core/diagnostics';
import type { Feature, HoleFeature, Id, ModelDocument, PatternFeature } from '../schema/types';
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

/**
 * Adds a mirror. Its plane is an origin plane, a reference plane (which must be in the document) or a flat face of a
 * body (which must be in the document). It mirrors the features in `seedFeatureIds`, or the target body when there are none.
 */
export function addMirror(doc: ModelDocument, mirror: PatternFeature, index?: number): ModelDocument {
  if (mirror.spec.type !== 'mirror') throw new EditError('NOT_A_MIRROR', `pattern ${mirror.id} is not a mirror`);
  if (mirror.target === undefined) throw new EditError('NO_TARGET', `mirror ${mirror.id} needs the body it mirrors`);
  if (!featureOf(doc, mirror.target)) throw new EditError('NO_SUCH_BODY', `no body ${mirror.target}`);
  const plane = mirror.spec.plane;
  if (plane.kind === 'referencePlane' && featureOf(doc, plane.featureId)?.kind !== 'referencePlane') {
    throw new EditError('NO_SUCH_PLANE', `mirror ${mirror.id} uses reference plane ${plane.featureId}, which is not a reference plane in the document`);
  }
  if (plane.kind === 'face' && !featureOf(doc, plane.target)) {
    throw new EditError('NO_SUCH_BODY', `the face of mirror ${mirror.id} is on body ${plane.target}, which is not in the document`);
  }
  for (const id of mirror.seedFeatureIds) {
    if (!featureOf(doc, id)) throw new EditError('NO_SUCH_SEED', `mirror ${mirror.id} repeats ${id}, which is not in the document`);
  }
  return addFeature(doc, mirror, index);
}

/**
 * Adds a pattern. It repeats the features in `seedFeatureIds`, or the target body when there are none. Each seed must be
 * an earlier feature in the document, and the target body must exist. Counts, spacings and axes are checked when the
 * document regenerates, where the expressions are known.
 */
export function addPattern(doc: ModelDocument, pattern: PatternFeature, index?: number): ModelDocument {
  if (pattern.spec.type === 'mirror') throw new EditError('NOT_A_PATTERN', `pattern ${pattern.id} is a mirror; use the mirror command`);
  if (pattern.target === undefined) throw new EditError('NO_TARGET', `pattern ${pattern.id} needs the body it repeats`);
  if (!featureOf(doc, pattern.target)) throw new EditError('NO_SUCH_BODY', `no body ${pattern.target}`);
  for (const id of pattern.seedFeatureIds) {
    if (!featureOf(doc, id)) throw new EditError('NO_SUCH_SEED', `pattern ${pattern.id} repeats ${id}, which is not in the document`);
  }
  return addFeature(doc, pattern, index);
}

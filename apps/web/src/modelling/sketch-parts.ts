// The editor's view of a stored sketch, and the stored form of the editor's model (P8-07). The stored sketch keeps its ellipses in
// SketchFeature.extraEntities (ADR-015), so the editor, which draws ellipses among its entities, reads and writes them here, at
// the document boundary. Every other extra kind (text, copied edges) is not editable yet: it is kept exactly as it was stored.
// Pure: no React, no document regeneration.

import type { ExtraSketchEntity, SketchFeature } from '@cad/document';
import type { SketchConstraint, SketchEntity } from '../sketch/model/types';

/** The entities the editor shows for a stored sketch: its own entities, then its ellipses. */
export function editorEntitiesOf(f: { readonly entities: readonly unknown[]; readonly extraEntities?: readonly ExtraSketchEntity[] }): SketchEntity[] {
  const own = f.entities as readonly SketchEntity[];
  const ellipses = (f.extraEntities ?? []).filter((e): e is Extract<ExtraSketchEntity, { kind: 'ellipse' }> => e.kind === 'ellipse');
  return [...own, ...(ellipses as unknown as SketchEntity[])];
}

/**
 * The stored parts of an editor model: its entities without the ellipses, and extraEntities that hold the ellipses first and
 * then the stored extras of the other kinds, unchanged. `stored` is the feature as it is in the document before the write.
 * The extraEntities key is left out when there are none, so a sketch without them saves to the same bytes as before (ADR-014).
 */
export function storedPartsOf(
  model: { readonly entities: readonly SketchEntity[] },
  stored: readonly ExtraSketchEntity[] | undefined,
): { entities: SketchFeature['entities']; extraEntities?: ExtraSketchEntity[] } {
  const entities = model.entities.filter((e) => e.kind !== 'ellipse') as unknown as SketchFeature['entities'];
  const ellipses = model.entities.filter((e) => e.kind === 'ellipse') as unknown as ExtraSketchEntity[];
  const others = (stored ?? []).filter((e) => e.kind !== 'ellipse');
  const extra = [...ellipses, ...others];
  return extra.length > 0 ? { entities, extraEntities: extra } : { entities };
}

/** A sketch feature with its entities and constraints replaced by the editor model's, keeping its other parts. */
export function withEditorModel(f: SketchFeature, model: { readonly entities: readonly SketchEntity[]; readonly constraints: readonly SketchConstraint[] }): SketchFeature {
  const { extraEntities: _stored, ...rest } = f;
  const parts = storedPartsOf(model, _stored);
  return { ...rest, entities: parts.entities, constraints: storedConstraints(model.constraints), ...(parts.extraEntities ? { extraEntities: parts.extraEntities } : {}) };
}

/** The constraints of an editor model, in the stored form. */
export function storedConstraints(constraints: readonly SketchConstraint[]): SketchFeature['constraints'] {
  return [...constraints] as SketchFeature['constraints'];
}

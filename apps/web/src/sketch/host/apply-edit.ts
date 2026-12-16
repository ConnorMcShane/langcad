/**
 * Applies a sketch edit to a model, and checks it first. Both hosts use these, so the memory host and the document host
 * agree on what an edit does. Pure.
 */
import type { SketchConstraint, SketchEdit, SketchEntity } from '../model/types';
import { validateBatch } from './validate';

export interface EditableModel {
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
}

/** What the edit would leave wrong, or null when it can be applied. */
export function editProblem(m: EditableModel, edit: SketchEdit): string | null {
  const gone = new Set(edit.removeIds);
  return validateBatch(
    { entities: m.entities.filter((e) => !gone.has(e.id)), constraints: m.constraints.filter((c) => !gone.has(c.id)) },
    { entities: edit.addEntities, constraints: edit.addConstraints, deferred: [] },
  );
}

/** The model after the edit: removed ids go, then the additions come in. */
export function applyEditTo(m: EditableModel, edit: SketchEdit): EditableModel {
  const gone = new Set(edit.removeIds);
  return {
    entities: [...m.entities.filter((e) => !gone.has(e.id)), ...edit.addEntities],
    constraints: [...m.constraints.filter((c) => !gone.has(c.id)), ...edit.addConstraints],
  };
}

// What a P7-00 step kind declares about itself: its default name, the problems with its stored form, and the bodies it
// writes, creates and consumes. The dependency graph and the regenerator read these, so a kind's body facts live in one place.

import type { BodyOperation, Feature, Id } from '../types';
import type { Problems } from './common';

export interface KindSpec<F extends Feature> {
  /** The default name stem: "Split" gives "Split 1" when none is taken. */
  readonly label: string;
  /** Problems with the stored form, in plain words. Empty when the feature is well formed. */
  readonly problems: (f: F) => Problems;
  /** The body it replaces (its contents change). Undefined when it writes no body. */
  readonly writes: (f: F) => Id | undefined;
  /** Whether it makes a body with its own id (the feature's id). */
  readonly creates: (f: F) => boolean;
  /** Bodies it removes from the model. A suppressed feature consumes nothing. */
  readonly consumes: (f: F) => readonly Id[];
}

/** The body facts of a feature that works on a body by an operation (as an extrude does). */
export function operationWrites(f: { readonly operation: BodyOperation; readonly target?: Id }): Id | undefined {
  return f.operation === 'newBody' ? undefined : f.target;
}

export function operationCreates(f: { readonly operation: BodyOperation }): boolean {
  return f.operation === 'newBody';
}

export const NO_BODIES: readonly Id[] = [];

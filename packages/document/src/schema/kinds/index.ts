// The P7-00 step kinds: the only list of them. Each kind's rules are in its own file. A feature whose kind is not in this
// list is kept as an unknown feature (schema/migrate.ts), as before P7-00.

import type { Feature, Id } from '../types';
import { isRecord, type Problems } from './common';
import { deleteBodyKind } from './delete-body';
import { extentToPlaneProblems } from './extent-to-plane';
import { helixKind } from './helix';
import { importKind } from './import';
import { loftKind } from './loft';
import { splitKind } from './split';
import { sweepKind } from './sweep';
import { threadKind } from './thread';
import type { KindSpec } from './spec';

export const NEW_KIND_SPECS = {
  split: splitKind,
  deleteBody: deleteBodyKind,
  sweep: sweepKind,
  loft: loftKind,
  helix: helixKind,
  thread: threadKind,
  import: importKind,
} as const;

export type NewKind = keyof typeof NEW_KIND_SPECS;

export const NEW_KINDS: ReadonlySet<string> = new Set(Object.keys(NEW_KIND_SPECS));

/** The default name stem of each new kind. */
export const KIND_LABELS: Readonly<Record<NewKind, string>> = Object.fromEntries(Object.entries(NEW_KIND_SPECS).map(([k, s]) => [k, s.label])) as Record<NewKind, string>;

export function isNewKind(kind: unknown): kind is NewKind {
  return typeof kind === 'string' && NEW_KINDS.has(kind);
}

/** The spec of a feature of a new kind. Each spec is only ever called with its own kind, so the cast is safe. */
function specOf(f: Feature): KindSpec<Feature> | undefined {
  if (!isNewKind(f.kind)) return undefined;
  return NEW_KIND_SPECS[f.kind] as unknown as KindSpec<Feature>;
}

/** Problems with the stored form of a feature of a new kind, in plain words. Other kinds, and any value that is not a feature, give none. */
export function kindProblems(f: unknown): Problems {
  if (!isRecord(f)) return [];
  if (f.kind === 'extrude') return extentToPlaneProblems(f.extent);
  if (!isNewKind(f.kind)) return [];
  return specOf(f as unknown as Feature)!.problems(f as unknown as Feature);
}

export interface BodyFacts {
  readonly writes: Id | undefined;
  readonly creates: boolean;
  readonly consumes: readonly Id[];
}

/** The body facts of a feature of a new kind; undefined for the kinds that predate P7-00 (their facts are in graph/graph.ts). */
export function bodyFacts(f: Feature): BodyFacts | undefined {
  const spec = specOf(f);
  if (!spec) return undefined;
  return { writes: spec.writes(f), creates: spec.creates(f), consumes: spec.consumes(f) };
}

// The Combine dialog's draft (P5-02): a main body, tool bodies, an operation (join, subtract or intersect) and whether the
// tool bodies are kept. The dialog stores this; the builder turns it into the document's boolean feature. The body ids are
// the ids of the features that make the bodies, as the document stores them.

import type { BooleanFeature, Id } from '@cad/document';
import { nameCheck, type BuildContext, type BuildResult, type FieldErrors, fail } from './feature-forms';

export type CombineOp = 'union' | 'subtract' | 'intersect';

export interface CombineDraft {
  readonly kind: 'boolean';
  readonly name: string;
  readonly op: CombineOp;
  /** The body that is changed. Empty until one is chosen. */
  readonly target: Id | '';
  readonly tools: readonly Id[];
  readonly keep: boolean;
}

export const COMBINE_OPS: readonly { readonly op: CombineOp; readonly label: string; readonly verb: string }[] = [
  { op: 'union', label: 'Join', verb: 'joined' },
  { op: 'subtract', label: 'Subtract', verb: 'subtracted' },
  { op: 'intersect', label: 'Intersect', verb: 'intersected' },
];

/** The default draft: the first body is the main body; the op comes from the toolbar's choice. */
export function defaultCombineDraft(name: string, firstBody: Id | '', op: CombineOp = 'union'): CombineDraft {
  return { kind: 'boolean', name, op, target: firstBody, tools: [], keep: false };
}

/**
 * The main body and tools from a view pick. The first body picked is the main body; later bodies are tools, and a tool
 * picked again is taken back out. The main body is never a tool.
 */
export function pickBody(d: CombineDraft, body: Id): CombineDraft {
  if (d.target === '') return { ...d, target: body, tools: d.tools.filter((t) => t !== body) };
  if (body === d.target) return d;
  const has = d.tools.includes(body);
  return { ...d, tools: has ? d.tools.filter((t) => t !== body) : [...d.tools, body] };
}

/** One line of what the combine will do, for the result section. */
export function combineSummary(op: CombineOp, tools: number, target: string): string {
  const bodies = `${tools} tool bod${tools === 1 ? 'y' : 'ies'}`;
  if (op === 'union') return `Join ${bodies} into ${target}.`;
  if (op === 'subtract') return `Subtract ${bodies} from ${target}.`;
  return `Keep only what ${target} shares with ${bodies}.`;
}

/** Builds the boolean feature. Missing choices are named in the fields they belong to. */
export function buildCombine(d: CombineDraft, ctx: BuildContext): BuildResult<BooleanFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (d.target === '') errors.target = 'Choose the main body: click a body in the view, or tick it in the list.';
  if (d.tools.length === 0) errors.tools = 'Choose at least one tool body: click another body in the view, or tick it in the list.';
  if (d.target !== '' && d.tools.includes(d.target)) errors.tools = 'A body cannot be combined with itself: the main body is not a tool.';
  if (Object.keys(errors).length > 0 || d.target === '') return fail(errors, Object.values(errors)[0]);
  return {
    ok: true,
    feature: {
      id: ctx.featureId,
      name: d.name.trim(),
      kind: 'boolean',
      suppressed: false,
      op: d.op,
      target: d.target,
      tools: [...d.tools],
      ...(d.keep ? { keepTools: true } : {}),
    },
  };
}

/** The draft that reproduces a stored boolean feature, for editing it. */
export function draftFromBoolean(f: BooleanFeature): CombineDraft {
  return { kind: 'boolean', name: f.name, op: f.op, target: f.target, tools: [...f.tools], keep: f.keepTools === true };
}

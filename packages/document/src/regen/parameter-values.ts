// Evaluates parameters in dependency order and checks each against its declared kind and range.
// Failures are recorded per parameter with a diagnostic. Dependents of a failed parameter are
// blocked by the regenerator, not here.

import type { Diagnostic, Span } from '../core/diagnostics';
import { ExpressionError, type Value, type Env, evaluateSource, ANGLE, DIMENSIONLESS, LENGTH, dimEquals, formatDimension, type Dimension } from '../expr';
import { type Graph, topologicalOrder } from '../graph/graph';
import type { Id, ModelDocument, Parameter, ParamKind } from '../schema/types';

export interface ParameterValues {
  /** Name to value, for every parameter that evaluated. This is the env for expressions. */
  readonly env: Env;
  /** Id to value. */
  readonly byId: ReadonlyMap<Id, Value>;
  /** Id to diagnostic, for every parameter that failed or sits on a cycle. */
  readonly issues: ReadonlyMap<Id, Diagnostic>;
  /** Parameter nodes that failed. Used to block dependents. */
  readonly failing: ReadonlySet<string>;
}

class ParameterFailure extends Error {
  readonly code: string;
  readonly span: Span;
  constructor(code: string, message: string, span: Span) {
    super(message);
    this.name = 'ParameterFailure';
    this.code = code;
    this.span = span;
  }
}

export function expectedDimension(kind: ParamKind): Dimension | undefined {
  switch (kind) {
    case 'length':
      return LENGTH;
    case 'angle':
      return ANGLE;
    case 'number':
      return DIMENSIONLESS;
    case 'boolean':
      return undefined;
  }
}

function whole(src: string): Span {
  return { start: 0, end: src.length };
}

function checkParameter(p: Parameter, v: Value): void {
  if (p.kind === 'boolean') {
    if (v.kind !== 'bool') throw new ExpressionError('TYPE', `${p.name} must be true or false`, whole(p.expr));
    return;
  }
  if (v.kind !== 'num') throw new ExpressionError('TYPE', `${p.name} must be a number`, whole(p.expr));
  const expected = expectedDimension(p.kind)!;
  if (!dimEquals(v.dim, expected)) {
    throw new ExpressionError('UNIT_MISMATCH', `${p.name} is ${formatDimension(v.dim)}, declared ${p.kind}`, whole(p.expr));
  }
  if ((p.min !== undefined && v.value < p.min) || (p.max !== undefined && v.value > p.max)) {
    throw new ParameterFailure('OUT_OF_RANGE', `${p.name} is outside [${p.min ?? '-inf'}, ${p.max ?? 'inf'}]`, whole(p.expr));
  }
}

export function evaluateParameters(doc: ModelDocument, graph: Graph, cyclic: ReadonlySet<string>, cycleOf: ReadonlyMap<string, readonly string[]>): ParameterValues {
  const paramsById = new Map(doc.parameters.map((p) => [p.id, p] as const));
  const values = new Map<string, Value>();
  const byId = new Map<Id, Value>();
  const issues = new Map<Id, Diagnostic>();
  const failing = new Set<string>();

  for (const node of topologicalOrder(graph, cyclic)) {
    if (!node.startsWith('p:')) continue;
    const id = node.slice(2);
    const p = paramsById.get(id);
    if (!p) continue;
    try {
      const v = evaluateSource(p.expr, values);
      checkParameter(p, v);
      values.set(p.name, v);
      byId.set(id, v);
    } catch (err) {
      failing.add(node);
      if (err instanceof ExpressionError || err instanceof ParameterFailure) {
        issues.set(id, { code: err.code, message: err.message, span: err.span });
      } else {
        throw err;
      }
    }
  }
  for (const node of cyclic) {
    if (!node.startsWith('p:')) continue;
    const id = node.slice(2);
    if (!paramsById.has(id)) continue;
    failing.add(node);
    issues.set(id, { code: 'CYCLE', message: `cycle: ${(cycleOf.get(node) ?? []).join(' -> ')}` });
  }
  return { env: values, byId, issues, failing };
}

// Selection rules whose numbers follow params (ADR-019): `near: (0, width / 2, 0)`. The formulas are worked out before a step is
// built, so everything that answers a rule sees plain numbers.

import { evaluateQuantity, LENGTH } from '../expr';
import type { Env } from '../expr';

/** The value with every rule's formulas worked out. A formula that fails keeps the last number: its param has the error already. */
export function settleRules<T>(value: T, env: Env): T {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    const out = value.map((v) => settleRules(v, env) as unknown);
    return (out.some((v, i) => v !== value[i]) ? out : value) as T;
  }
  const rec = value as Record<string, unknown>;
  if (rec.kind === 'select') {
    if (!rec.nearBy && !rec.radiusBy) return value;
    const of = (x: { expr: string }): number => evaluateQuantity(x.expr, env, LENGTH).value;
    try {
      return { ...rec, ...(rec.nearBy ? { near: (rec.nearBy as { expr: string }[]).map(of) } : {}), ...(rec.radiusBy ? { radius: of(rec.radiusBy as { expr: string }) } : {}) } as T;
    } catch {
      return value;
    }
  }
  let out: Record<string, unknown> | undefined;
  for (const [k, v] of Object.entries(rec)) {
    const n = settleRules(v, env);
    if (n !== v) (out ??= { ...rec })[k] = n;
  }
  return (out ?? value) as T;
}

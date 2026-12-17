/**
 * A length field that takes a name or a formula, read the way the Dimension box reads one: the same checker, the same
 * scope of named values. The value is in millimetres; the expression is the one to store.
 */
import { NO_SIZE_SCOPE, checkSize, type SizeScope } from '@cad/document';
import type { NumericFieldSpec } from './numeric';

/** The text read as a length: the stored expression and its value in mm, or the reason it cannot be used. */
export type LengthRead = { readonly ok: true; readonly expr: string; readonly value: number } | { readonly ok: false; readonly message: string };

export function readLength(text: string, scope: SizeScope = NO_SIZE_SCOPE): LengthRead {
  const r = checkSize(text, 'mm', scope);
  return r.ok ? { ok: true, expr: r.expr, value: r.value } : { ok: false, message: r.message };
}

/** The numeric field for a length that accepts a name or a formula. */
export function lengthField(label: string, scope: () => SizeScope): NumericFieldSpec {
  return { label, unit: 'mm', expression: true, parse: (text) => {
    const r = readLength(text, scope());
    return r.ok ? r.value : null;
  } };
}

/**
 * Reads what a person types into a dimension value box or a dimension label. The rules and the words of the
 * refusals live in the document package (checkSize), so the sketch, the host and any AI share them. This file only
 * shapes the result for the sketch: a plain number, a number with a unit, an expression, or an expression over the
 * document's named values (a parameter such as "width / 2"). A name is looked up in the scope the caller gives.
 */
import { NO_SIZE_SCOPE, checkSize, sizeValue, type SizeScope, type SizeUnit } from '@cad/document';

export type ValueUnit = SizeUnit;

export type ParsedValue =
  | { readonly ok: true; readonly expr: string; readonly value: number; readonly unit: ValueUnit }
  | { readonly ok: false; readonly error: string };

/**
 * Parses a typed dimension value for a length (unit "mm") or an angle (unit "deg"). A bare number takes the unit of
 * the dimension. `scope` gives the named values a size may read; without it a name is refused with a plain message.
 */
export function parseDimensionValue(text: string, unit: ValueUnit, scope: SizeScope = NO_SIZE_SCOPE): ParsedValue {
  const r = checkSize(text, unit, scope);
  return r.ok ? { ok: true, expr: r.expr, value: r.value, unit } : { ok: false, error: r.message };
}

/** The value of a stored expression in display units, or null when it cannot be read in this scope. */
export function displayValue(expr: string, unit: ValueUnit, scope: SizeScope = NO_SIZE_SCOPE): number | null {
  return sizeValue(expr, unit, scope);
}

/** The unit for a dimension kind: angles in degrees, everything else in millimetres. */
export function unitForKind(kind: 'angle' | 'linear' | 'horizontal' | 'vertical' | 'radius' | 'diameter'): ValueUnit {
  return kind === 'angle' ? 'deg' : 'mm';
}

/** Text for the value box: a measured value shown without trailing zeros. */
export function formatMeasure(v: number): string {
  return Number(v.toFixed(3)).toString();
}

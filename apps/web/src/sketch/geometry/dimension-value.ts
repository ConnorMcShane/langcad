/**
 * Reads what a person types into a dimension value box or a dimension label.
 * Accepts a plain number (taken in the unit of the dimension), a number with a
 * unit ("1.5 in", "30 deg", "30°"), or an expression the document's expression
 * language can evaluate ("2 * 20 mm"). Names are looked up in an empty
 * environment, so a name such as "wall" is refused: the dev host has no
 * parameters. Returns the expression to store, and the value in display units
 * (mm for lengths, degrees for angles).
 */
import { ANGLE, ExpressionError, LENGTH, evaluateQuantity, type Dimension } from '@cad/document';

export type ValueUnit = 'mm' | 'deg';

export type ParsedValue =
  | { readonly ok: true; readonly expr: string; readonly value: number; readonly unit: ValueUnit }
  | { readonly ok: false; readonly error: string };

const PLAIN_NUMBER = /^[-+]?(\d+(\.\d+)?|\.\d+)$/;

function fail(error: string): ParsedValue {
  return { ok: false, error };
}

function sameDim(a: Dimension, b: Dimension): boolean {
  return a.length === b.length && a.angle === b.angle;
}

/** A plain-words message for a value that cannot be used. `mismatch` names the kind the value really is. */
export function explainValueError(e: unknown, unit: ValueUnit, mismatch?: 'length' | 'angle'): string {
  const example = unit === 'deg' ? 'such as 30 or 45 deg' : 'such as 40 mm or 1.5 in';
  if (mismatch === 'length') return 'That is a length. Type an angle, such as 30 or 45 deg.';
  if (mismatch === 'angle') return 'That is an angle. Type a length, such as 40 mm or 1.5 in.';
  if (e instanceof ExpressionError) {
    switch (e.code) {
      case 'UNKNOWN_IDENTIFIER': {
        const name = /'([^']+)'/.exec(e.message)?.[1] ?? 'that name';
        return `There is no value called ${name} here. Type a number, ${example}.`;
      }
      case 'UNKNOWN_UNIT':
        return `That unit is not known. Use a unit ${example}.`;
      case 'DIVISION_BY_ZERO':
        return 'That divides by zero. Check the expression.';
      case 'UNIT_MISMATCH':
      case 'WRONG_UNIT':
        return unit === 'deg' ? 'That is a length. Type an angle, such as 30 or 45 deg.' : 'That is an angle. Type a length, such as 40 mm or 1.5 in.';
      case 'PARSE':
        return `Could not read that. Type a number, ${example}.`;
      default:
        return `Could not use that value. Type a number, ${example}.`;
    }
  }
  return `Could not use that value. Type a number, ${example}.`;
}

/**
 * Parses a typed dimension value for a length (unit "mm") or an angle (unit "deg").
 * A bare number takes the unit of the dimension. A value that must be positive is
 * refused with a plain message when it is zero or negative.
 */
export function parseDimensionValue(text: string, unit: ValueUnit): ParsedValue {
  const src = text.trim().replace(/°/g, ' deg').replace(/\s+/g, ' ');
  if (src === '') return fail(`Type a value, ${unit === 'deg' ? 'such as 30 or 45 deg' : 'such as 40 mm or 1.5 in'}.`);
  if (PLAIN_NUMBER.test(src)) {
    const value = Number(src);
    if (value <= 0) return fail('A dimension must be greater than zero.');
    return { ok: true, expr: `${src} ${unit}`, value, unit };
  }
  let quantity: { value: number; dim: Dimension };
  try {
    quantity = evaluateQuantity(src, new Map());
  } catch (e) {
    return fail(explainValueError(e, unit));
  }
  const dimensionless = quantity.dim.length === 0 && quantity.dim.angle === 0;
  let value: number;
  if (dimensionless) {
    // A dimensionless expression takes the unit of the dimension, as a bare number does.
    value = quantity.value;
  } else if (sameDim(quantity.dim, LENGTH)) {
    if (unit === 'deg') return fail(explainValueError(null, 'deg', 'length'));
    value = quantity.value;
  } else if (sameDim(quantity.dim, ANGLE)) {
    if (unit === 'mm') return fail(explainValueError(null, 'mm', 'angle'));
    value = (quantity.value * 180) / Math.PI;
  } else {
    return fail(`Use a length or an angle here, such as ${unit === 'deg' ? '30 or 45 deg' : '40 mm or 1.5 in'}.`);
  }
  if (!Number.isFinite(value)) return fail('That value is too large to use.');
  if (value <= 0) return fail('A dimension must be greater than zero.');
  const expr = dimensionless ? `${src} ${unit}` : src;
  return { ok: true, expr, value, unit };
}

/** The unit for a dimension kind: angles in degrees, everything else in millimetres. */
export function unitForKind(kind: 'angle' | 'linear' | 'horizontal' | 'vertical' | 'radius' | 'diameter'): ValueUnit {
  return kind === 'angle' ? 'deg' : 'mm';
}

/** The value of a stored expression in display units, or null when it cannot be evaluated here. */
export function displayValue(expr: string, unit: ValueUnit): number | null {
  const r = parseDimensionValue(expr, unit);
  return r.ok ? r.value : null;
}

/** Text for the value box: a measured value shown without trailing zeros. */
export function formatMeasure(v: number): string {
  return Number(v.toFixed(3)).toString();
}

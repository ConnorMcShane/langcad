// Sizes typed into a sketch: one expression, checked against the document's named values, with the reason in plain
// words. This is the domain path for sketch sizes: the sketch tools, the sketch host and any AI use the same checks.
// The user's text is kept as the stored expression when it reads a name, so a parameter change reaches the size.

import { ExpressionError } from './ast';
import { evaluateQuantity, type Value } from './evaluate';
import { referencedNames } from './references';
import { ANGLE, LENGTH, dimEquals, formatDimension, type Dimension } from './units';

/** The unit a size is typed in: millimetres for a length, degrees for an angle. */
export type SizeUnit = 'mm' | 'deg';

/** A name that exists in the document but has no value. `circular` is true when its own expression loops. */
export interface BrokenName {
  readonly message: string;
  readonly circular: boolean;
}

/** The names a size may read: the values that evaluated, and the names that exist but cannot be used. */
export interface SizeScope {
  readonly env: ReadonlyMap<string, Value>;
  readonly broken: ReadonlyMap<string, BrokenName>;
}

export const NO_SIZE_SCOPE: SizeScope = { env: new Map(), broken: new Map() };

export type SizeErrorCode =
  | 'EMPTY'
  | 'PARSE'
  | 'UNKNOWN_NAME'
  | 'BROKEN_NAME'
  | 'CIRCULAR'
  | 'UNKNOWN_UNIT'
  | 'DIVIDES_BY_ZERO'
  | 'WRONG_KIND'
  | 'NON_POSITIVE'
  | 'TOO_LARGE';

export type SizeCheck =
  | {
      readonly ok: true;
      /** The expression to store. A plain number gets its unit, as the stored form always has one. */
      readonly expr: string;
      /** The value in display units: millimetres for a length, degrees for an angle. */
      readonly value: number;
      /** The names the expression reads, sorted. Empty for a plain number or an expression with no names. */
      readonly names: readonly string[];
    }
  | {
      readonly ok: false;
      readonly code: SizeErrorCode;
      readonly message: string;
      /** A name the user probably meant, when one is close enough. */
      readonly suggestion: string | null;
    };

const PLAIN_NUMBER = /^[-+]?(\d+(\.\d+)?|\.\d+)$/;

export function examplesFor(unit: SizeUnit): string {
  return unit === 'deg' ? 'such as 30 or 45 deg' : 'such as 40 mm or 1.5 in';
}

/** Every name a size can read, sorted. */
export function scopeNames(scope: SizeScope): string[] {
  return [...new Set([...scope.env.keys(), ...scope.broken.keys()])].sort();
}

/** The edit distance between two names, case-insensitive. A swap of two neighbouring letters counts as one edit. */
function distance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) => [i, ...new Array<number>(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0]![j] = j;
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[x.length]![y.length]!;
}

/** The name closest to `name`, when it is close enough to be a likely typing slip. Null otherwise. */
export function closestName(name: string, names: readonly string[]): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  const limit = Math.max(1, Math.floor(name.length / 3));
  for (const n of names) {
    const d = distance(name, n);
    if (d < bestD && d <= limit) {
      best = n;
      bestD = d;
    }
  }
  return best;
}

/**
 * Names the user may mean for the word being typed at the end of `text`: the names that start with that word, then
 * those that contain it. The word itself is left out when it is already a whole name.
 */
export function nameCompletions(text: string, names: readonly string[], limit = 8): { word: string; matches: string[] } {
  const word = /[A-Za-z_][A-Za-z0-9_]*$/.exec(text)?.[0] ?? '';
  if (word === '') return { word, matches: [] };
  const w = word.toLowerCase();
  const others = names.filter((n) => n !== word);
  const starts = others.filter((n) => n.toLowerCase().startsWith(w));
  const inside = others.filter((n) => !n.toLowerCase().startsWith(w) && n.toLowerCase().includes(w));
  return { word, matches: [...starts, ...inside].slice(0, limit) };
}

function fail(code: SizeErrorCode, message: string, suggestion: string | null = null): SizeCheck {
  return { ok: false, code, message, suggestion };
}

function fromExpression(e: unknown, unit: SizeUnit): SizeCheck {
  const example = examplesFor(unit);
  if (e instanceof ExpressionError) {
    switch (e.code) {
      case 'UNKNOWN_IDENTIFIER': {
        const name = /'([^']+)'/.exec(e.message)?.[1] ?? 'that name';
        return fail('UNKNOWN_NAME', `There is no value called ${name} here. Type a number, ${example}, or a parameter name.`);
      }
      case 'UNKNOWN_UNIT':
        return fail('UNKNOWN_UNIT', `That unit is not known. Use a unit ${example}.`);
      case 'DIVISION_BY_ZERO':
        return fail('DIVIDES_BY_ZERO', 'That divides by zero. Check the expression.');
      case 'UNIT_MISMATCH':
      case 'WRONG_UNIT':
        return fail('WRONG_KIND', wrongKindMessage(unit, null));
      case 'PARSE':
        return fail('PARSE', `Could not read that. Type a number, ${example}.`);
      default:
        return fail('PARSE', `Could not use that value. Type a number, ${example}.`);
    }
  }
  return fail('PARSE', `Could not use that value. Type a number, ${example}.`);
}

function wrongKindMessage(unit: SizeUnit, found: 'length' | 'angle' | null): string {
  if (unit === 'deg') return found === 'length' ? 'That is a length. Type an angle, such as 30 or 45 deg.' : 'That is not an angle. Type an angle, such as 30 or 45 deg.';
  return found === 'angle' ? 'That is an angle. Type a length, such as 40 mm or 1.5 in.' : 'That is not a length. Type a length, such as 40 mm or 1.5 in.';
}

/**
 * Checks a size typed for `unit`. The result is either the expression to store with its value in display units, or
 * the reason it cannot be used, in plain words, with the name the user probably meant.
 */
export function checkSize(text: string, unit: SizeUnit, scope: SizeScope = NO_SIZE_SCOPE): SizeCheck {
  const src = text.trim().replace(/°/g, ' deg').replace(/\s+/g, ' ');
  if (src === '') return fail('EMPTY', `Type a value, ${examplesFor(unit)}.`);
  if (PLAIN_NUMBER.test(src)) {
    const value = Number(src);
    if (value <= 0) return fail('NON_POSITIVE', 'A dimension must be greater than zero.');
    return { ok: true, expr: `${src} ${unit}`, value, names: [] };
  }
  let names: string[];
  try {
    names = [...referencedNames(src)].sort();
  } catch (e) {
    return fromExpression(e, unit);
  }
  for (const name of names) {
    if (scope.env.has(name)) continue;
    const broken = scope.broken.get(name);
    if (broken) return fail(broken.circular ? 'CIRCULAR' : 'BROKEN_NAME', broken.message);
    const near = closestName(name, scopeNames(scope));
    return fail(
      'UNKNOWN_NAME',
      near ? `There is no value called ${name} here. Did you mean ${near}?` : `There is no value called ${name} here. Type a number, ${examplesFor(unit)}, or a parameter name.`,
      near,
    );
  }
  let quantity: { value: number; dim: Dimension };
  try {
    quantity = evaluateQuantity(src, scope.env);
  } catch (e) {
    return fromExpression(e, unit);
  }
  const dimensionless = quantity.dim.length === 0 && quantity.dim.angle === 0;
  let value: number;
  if (dimensionless) {
    // A dimensionless expression takes the unit of the dimension, as a bare number does.
    value = quantity.value;
  } else if (dimEquals(quantity.dim, LENGTH)) {
    if (unit === 'deg') return fail('WRONG_KIND', wrongKindMessage(unit, 'length'));
    value = quantity.value;
  } else if (dimEquals(quantity.dim, ANGLE)) {
    if (unit === 'mm') return fail('WRONG_KIND', wrongKindMessage(unit, 'angle'));
    value = (quantity.value * 180) / Math.PI;
  } else {
    return fail('WRONG_KIND', `Use a length or an angle here, not ${formatDimension(quantity.dim)}. Type ${unit === 'deg' ? 'an angle, such as 30 deg' : 'a length, such as 40 mm'}.`);
  }
  if (!Number.isFinite(value)) return fail('TOO_LARGE', 'That value is too large to use.');
  if (value <= 0) return fail('NON_POSITIVE', 'A dimension must be greater than zero.');
  const expr = dimensionless ? `${src} ${unit}` : src;
  return { ok: true, expr, value, names };
}

/** The value of a stored size in display units, or null when it cannot be evaluated in this scope. */
export function sizeValue(expr: string, unit: SizeUnit, scope: SizeScope = NO_SIZE_SCOPE): number | null {
  const r = checkSize(expr, unit, scope);
  return r.ok ? r.value : null;
}

/** True when a stored size reads a named value (so its label says "fx" and it follows that value). */
export function readsNames(expr: string): boolean {
  try {
    return referencedNames(expr).size > 0;
  } catch {
    return false;
  }
}

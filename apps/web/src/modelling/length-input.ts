// Reads and writes lengths typed by the user. Parsing is the document's expression parser, so units are the ones it
// knows (mm, cm, m, in) and the value is converted by it. Limits belong here, not in the UI: the kernel's smallest and
// largest lengths. Output is fixed notation, because the expression language has no exponent form for tiny values.

import { evaluateQuantity, ExpressionError, LENGTH, OTHER_UNIT_KINDS, UNITS, unitProblemText, type Dimension } from '@cad/document';

/** The kernel's length range in mm (packages/kernel/src/validate.ts: MIN_LENGTH, MAX_LENGTH). */
export const LENGTH_LIMITS_MM = { min: 1e-6, max: 1e6 } as const;

/** The length units the parser accepts, for messages. */
export const LENGTH_UNITS: readonly string[] = Object.keys(UNITS).filter((u) => isLength(UNITS[u]!.dim));

export type LengthParse = { readonly ok: true; readonly mm: number } | { readonly ok: false; readonly message: string };

function isLength(d: Dimension): boolean {
  return d.length === 1 && d.angle === 0;
}

function refuse(message: string): LengthParse {
  return { ok: false, message };
}

/**
 * Reads a length typed by the user. A bare number is taken in mm, the document's display unit. Anything else must be a
 * length in one of the parser's units. On refusal the message says why; nothing is changed by the caller.
 */
export function parseLengthMm(text: string): LengthParse {
  const src = text.trim();
  if (src === '') return refuse(`Enter a length, for example 25 mm, 1 in or 2.5 cm.`);
  // A number followed by a word that is not a unit: name the unit, whatever the parser's own error says.
  const unitWord = /^[-+]?(?:\d+\.?\d*|\.\d+)\s*([A-Za-z]+)$/.exec(src);
  if (unitWord && !Object.prototype.hasOwnProperty.call(UNITS, unitWord[1]!)) {
    const other = Object.prototype.hasOwnProperty.call(OTHER_UNIT_KINDS, unitWord[1]!) ? OTHER_UNIT_KINDS[unitWord[1]!] : undefined;
    if (other) return refuse(unitProblemText('WRONG_UNIT', `${unitWord[1]} is a ${other} unit`, LENGTH));
    return refuse(`"${src}" has a unit this does not know (${unitWord[1]}). Lengths take ${LENGTH_UNITS.join(', ')}.`);
  }
  let mm: number;
  try {
    const q = evaluateQuantity(src, new Map());
    if (!Number.isFinite(q.value)) return refuse(`"${src}" is not a finite length.`);
    if (q.dim.angle !== 0) return refuse(`"${src}" is an angle. Enter a length: ${LENGTH_UNITS.join(', ')}.`);
    if (q.dim.length !== 0 && !isLength(q.dim)) return refuse(`"${src}" is not a length. Enter a length: ${LENGTH_UNITS.join(', ')}.`);
    mm = q.value;
  } catch (err) {
    if (err instanceof ExpressionError) {
      if (err.code === 'WRONG_UNIT' || err.code === 'UNKNOWN_UNIT') return refuse(unitProblemText(err.code, err.message, LENGTH));
      if (err.code === 'UNKNOWN_IDENTIFIER') {
        return refuse(`"${src}" has a unit or name this does not know. Lengths take ${LENGTH_UNITS.join(', ')}.`);
      }
      return refuse(`"${src}" is not a length. Enter a number and a unit, such as 25 mm, 1 in or 2.5 cm.`);
    }
    return refuse(`"${src}" is not a length.`);
  }
  if (mm < LENGTH_LIMITS_MM.min) {
    return refuse(`${formatMm(mm)} mm is below the smallest length the kernel builds, ${formatMm(LENGTH_LIMITS_MM.min)} mm.`);
  }
  if (mm > LENGTH_LIMITS_MM.max) {
    return refuse(`${formatMm(mm)} mm is above the largest length the kernel builds, ${formatMm(LENGTH_LIMITS_MM.max)} mm.`);
  }
  return { ok: true, mm };
}

/** Fixed notation with up to 9 decimals and no trailing zeros: 25, 0.5, 0.000001. Never an exponent. */
export function formatMm(mm: number): string {
  const s = mm.toFixed(9).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

/** The text a stored length expression shows as, in mm, when it is a plain length. Otherwise the expression itself. */
export function lengthText(expr: string): string {
  const parsed = parseLengthMm(expr);
  return parsed.ok ? formatMm(parsed.mm) : expr;
}

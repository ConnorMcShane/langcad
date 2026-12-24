// Which sizes of a new part the request did not give. Worked out from the texts alone, so it does not depend on what a model says
// about its own guesses.

import { compileProgram, type Parameter } from '@cad/document';

export interface ChosenSize {
  readonly name: string;
  readonly expr: string;
}

const TO_MM: Readonly<Record<string, number>> = { mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4, inches: 25.4, '"': 25.4, '″': 25.4, ft: 304.8, deg: 1, '°': 1, degrees: 1 };
const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** Every length, angle and count a person may have meant with the numbers in a text, in mm, degrees or pieces. */
export function numbersIn(text: string): readonly number[] {
  const found = [...text.toLowerCase().matchAll(/(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+))?\s*(mm|cm|inches|inch|in|ft|m|deg(?:rees)?|°|"|″)?(?![a-z])/g)].map((m) => ({ value: Number(m[1]!.replace(',', '.')) / Number(m[2] ?? 1), unit: m[3] }));
  // '4 x 6 x 2 cm' gives its unit once, at the end.
  const units = new Set(found.flatMap((f) => (f.unit ? [TO_MM[f.unit]!] : [])).concat(1));
  const out = found.flatMap((f) => (f.unit ? [f.value * TO_MM[f.unit]!] : [...units].map((u) => f.value * u)));
  for (const [i, w] of WORDS.entries()) if (new RegExp(`\\b${w}\\b`, 'i').test(text)) out.push(i + 1);
  return out;
}

/** The number a parameter is set to, or null when it is worked out from others. */
function plainValue(p: Parameter): number | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|in|m|deg)?\s*$/.exec(p.expr);
  return m ? Math.abs(Number(m[1])) * (m[2] ? TO_MM[m[2]]! : 1) : null;
}

/**
 * The parameters that are new or changed since `before`, with a value that is not in what the person `said`. Half and double of a
 * number they gave count as given: a diameter of 40 may be written as a radius of 20. A number of pieces must be the same.
 */
export function chosenSizes(source: string, before: string, said: string): readonly ChosenSize[] {
  const old = new Map(compileProgram(before).document.parameters.map((p) => [p.name, p.expr]));
  const given = numbersIn(said);
  const sizes = given.flatMap((x) => [x, x / 2, x * 2]);
  return compileProgram(source).document.parameters.flatMap((p) => {
    const value = plainValue(p);
    if (value === null || value === 0 || old.get(p.name) === p.expr) return [];
    return (/[a-z]/.test(p.expr) ? sizes : given).some((g) => Math.abs(g - value) <= Math.max(0.006, value * 1e-4)) ? [] : [{ name: p.name, expr: p.expr }];
  });
}

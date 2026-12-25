// Writes the sizes and notes of a drawing into a program: one line for each. A mark is known by its place among them.
import { compileProgram, type SheetMark } from './compile';
import { quoteName } from './syntax';

export type NewMark = Omit<SheetMark, 'span'>;

const place = (p: readonly [number, number]): string => `(${p.map((x) => String(Number(x.toFixed(2)) + 0)).join(', ')})`;

function lineOf(m: NewMark): string {
  const start = `${quoteName(m.body)}, view: ${m.view}`;
  if (m.from) return `drawing_size(${start}, from: ${place(m.from)}, to: ${place(m.to)}, at: ${place(m.at)})`;
  return `drawing_note(${start}, to: ${place(m.to)}, at: ${place(m.at)}, text: ${JSON.stringify(m.text ?? '')})`;
}

/** The program with one mark more, or with the mark at `index` changed. Everything else stays as it was written. */
export function withMark(source: string, mark: NewMark, index?: number): string {
  const known = index === undefined ? undefined : compileProgram(source).sheet[index];
  return known ? source.slice(0, known.span.start) + lineOf(mark) + source.slice(known.span.end) : `${source.trimEnd()}\n${lineOf(mark)}\n`;
}

export function withoutMark(source: string, index: number): string {
  const known = compileProgram(source).sheet[index];
  return known ? withoutLine(source, known.span) : source;
}

/** Takes a statement out, with its line when it stands alone there. */
export function withoutLine(source: string, { start, end }: { readonly start: number; readonly end: number }): string {
  const from = source.lastIndexOf('\n', start - 1) + 1;
  const to = source.indexOf('\n', end);
  const alone = (source.slice(from, start) + (to < 0 ? source.slice(end) : source.slice(end, to))).trim() === '';
  return alone ? source.slice(0, from) + (to < 0 ? '' : source.slice(to + 1)) : source.slice(0, start) + source.slice(end);
}

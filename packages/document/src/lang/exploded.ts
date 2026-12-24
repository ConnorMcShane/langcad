// Writes the places of the exploded view into a program: one explode(...) line for each part that was moved by hand.
import { compileProgram } from './compile';
import { quoteName } from './syntax';

const mm = (x: number): string => (Math.round(x) === 0 ? '0' : `${Math.round(x)} mm`);

/** The program with the place of one part changed or added. Everything else stays as it was written. */
export function withExploded(source: string, body: string, by: readonly [number, number, number]): string {
  const line = `explode(${quoteName(body)}, by: (${by.map(mm).join(', ')}))`;
  const known = compileProgram(source).exploded.get(body);
  if (known) return source.slice(0, known.span.start) + line + source.slice(known.span.end);
  return `${source.trimEnd()}\n${line}\n`;
}

/** The program without any place given by hand: the exploded view is worked out again. */
export function withoutExploded(source: string): string {
  return [...compileProgram(source).exploded.values()]
    .sort((a, b) => b.span.start - a.span.start)
    .reduce((s, { span }) => {
      const start = s.lastIndexOf('\n', span.start - 1) + 1;
      const end = s.indexOf('\n', span.end);
      const alone = s.slice(start, span.start).trim() === '' && (end < 0 ? s.slice(span.end) : s.slice(span.end, end)).trim() === '';
      return alone ? s.slice(0, start) + (end < 0 ? '' : s.slice(end + 1)) : s.slice(0, span.start) + s.slice(span.end);
    }, source);
}

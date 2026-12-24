// Writes the material and the colour of a part into a program: one look(...) line for each part.
import { COLOURS } from '../data/materials';
import { compileProgram } from './compile';
import { quoteName } from './syntax';

export interface Look {
  /** A name from MATERIALS. */
  readonly material?: string;
  /** As '#rrggbb'. */
  readonly color?: string;
}

/** The program with the look of one part changed, added or, when nothing is left of it, taken away. The rest stays as it was written. */
export function withLook(source: string, body: string, look: Look): string {
  const named = look.color === undefined ? undefined : (Object.entries(COLOURS).find(([, hex]) => hex === look.color)?.[0] ?? `"${look.color}"`);
  const settings = [...(look.material ? [`material: ${look.material}`] : []), ...(named ? [`color: ${named}`] : [])];
  const line = settings.length === 0 ? '' : `look(${quoteName(body)}, ${settings.join(', ')})`;
  const known = compileProgram(source).looks.get(body);
  if (!known) return line === '' ? source : `${source.trimEnd()}\n${line}\n`;
  const { start, end } = known.span;
  if (line !== '') return source.slice(0, start) + line + source.slice(end);
  const from = source.lastIndexOf('\n', start - 1) + 1;
  const to = source.indexOf('\n', end);
  const alone = (source.slice(from, start) + (to < 0 ? source.slice(end) : source.slice(end, to))).trim() === '';
  return alone ? source.slice(0, from) + (to < 0 ? '' : source.slice(to + 1)) : source.slice(0, start) + source.slice(end);
}

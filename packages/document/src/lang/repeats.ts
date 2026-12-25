import { parseProgram, quoteName, type Statement } from './syntax';

/** Steps that change a body, and so are often written as `part = fillet(...)`, the way a variable is set again in other languages. */
const CHANGES = new Set(['fillet', 'chamfer', 'shell', 'hole', 'thread', 'channel', 'draft', 'move', 'rotate', 'place', 'scale', 'mirror', 'linear_pattern', 'circular_pattern', 'union', 'subtract', 'common', 'split']);

export interface Renamed {
  readonly from: string;
  readonly to: string;
  /** The name belongs to a param, so it is not the name of a body. */
  readonly param: boolean;
}

/**
 * Gives a step that sets a name again its own name: `part = fillet(edges(part...))` becomes `part_2 = fillet(...)`. The body is still
 * called `part`, so the rest of the program keeps its meaning. Only for a step that changes what the name already stands for. Two
 * versions of one step, or two different things with one name, stay as they are, and are an error for the writer to settle.
 */
export function nameRepeats(source: string): { source: string; renamed: Renamed[] } {
  const { statements, diagnostics } = parseProgram(source);
  if (diagnostics.length > 0) return { source, renamed: [] };
  const taken = new Set(statements.flatMap((s) => (s.name ? [s.name.name] : [])));
  /** For each name, every name it is made from, also by way of other steps. */
  const madeFrom = new Map<string, Set<string>>();
  const seen = new Set<string>();
  const params = new Set(statements.flatMap((s) => (s.kind === 'param' && s.name ? [s.name.name] : [])));
  const edits: (Renamed & { start: number; end: number })[] = [];
  for (const s of statements) {
    if (!s.name) continue;
    const name = s.name.name;
    const from = new Set([...mentioned(source, s)].filter((n) => seen.has(n)).flatMap((n) => [n, ...(madeFrom.get(n) ?? [])]));
    if (seen.has(name) && from.has(name) && changesBody(s)) {
      let k = 2;
      while (taken.has(`${name}_${k}`)) k++;
      const to = `${name}_${k}`;
      taken.add(to);
      edits.push({ from: name, to, param: params.has(name), start: s.name.span.start, end: s.name.span.end });
    }
    seen.add(name);
    madeFrom.set(name, new Set([...(madeFrom.get(name) ?? []), ...from]));
  }
  let next = source;
  for (const e of [...edits].reverse()) next = next.slice(0, e.start) + quoteName(e.to) + next.slice(e.end);
  return { source: next, renamed: edits.map(({ from, to, param }) => ({ from, to, param })) };
}

function changesBody(s: Statement): boolean {
  if (s.kind !== 'step' || s.value.t !== 'call' || s.value.path.length !== 1) return false;
  const has = (n: string): boolean => s.value.t === 'call' && s.value.args.some((a) => a.name?.name === n);
  // A copy is a new body. Which of the two the name means below is for the writer to say.
  if (has('copy')) return false;
  return CHANGES.has(s.value.path[0]!.name) || has('join') || has('cut') || has('intersect');
}

/** The words of a statement that can be names of steps: not its own name, and not the names of settings. */
function mentioned(source: string, s: Statement): Set<string> {
  const body = source.slice(s.name!.span.end, s.span.end).replace(/#[^\n]*/g, '').replace(/"[^"\n]*"/g, '');
  return new Set([...body.matchAll(/[A-Za-z_][A-Za-z0-9_]*(?!\s*:|[A-Za-z0-9_])/g)].map((m) => m[0]));
}

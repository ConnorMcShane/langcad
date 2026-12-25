// A step that was changed in the app keeps the words it was written in. The step is printed as it was and as it is now. Where the
// two prints agree nothing was changed, so the program's own text stays, such as hole(marks) for every mark of a sketch. Where they
// do not, the new words take the place of the old ones. In a sketch that goes for each shape and rule in its block. The caller compiles the result and compares it, so this may give up freely.

import { parseProgram, type Arg, type Statement, type Value } from './syntax';

interface Call {
  readonly text: string;
  readonly statement: Statement;
  readonly value: Value & { t: 'call' };
}

function callOf(text: string): Call | undefined {
  const { statements, diagnostics } = parseProgram(text);
  const s = statements[0];
  if (statements.length !== 1 || diagnostics.length > 0 || s?.kind !== 'step' || s.value.t !== 'call') return undefined;
  return { text, statement: s, value: s.value };
}

const words = (c: Call, v: Value): string => c.text.slice(v.span.start, v.span.end).trim();
const headOf = (c: Call): string => c.text.slice(0, c.value.span.start);
const functionOf = (c: Call): string => c.value.path.map((p) => p.name).join('.');

/** Settings by name; the ones without a name by their place. */
function settings(c: Call): Map<string, Arg> {
  let place = 0;
  return new Map(c.value.args.map((a) => [a.name?.name ?? `#${place++}`, a]));
}

/** The text of one setting. In a place such as (40, 0, 0) only the numbers that changed are replaced. */
function merged(own: Call, mine: Value, was: Call, before: Value, now: Call, after: Value): string {
  if (words(was, before) === words(now, after)) return words(own, mine);
  if (mine.t !== 'tuple' || before.t !== 'tuple' || after.t !== 'tuple' || mine.items.length !== before.items.length || before.items.length !== after.items.length) return words(now, after);
  return `(${mine.items.map((x, i) => merged(own, x, was, before.items[i]!, now, after.items[i]!)).join(', ')})`;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** What two prints of one line of a sketch have in common: a guess is a place the solver starts from, not something that is said. */
const saying = (text: string): string => text.replace(/guess: (\([^()]*\)|[^,()]+)/g, 'guess');

/**
 * The edits for the shapes and rules of a sketch. A shape such as rect(...) is many lines in a print, so a line that changed or went
 * is only looked for among the lines that the program has itself. Undefined when it is not there.
 */
function blockEdits(own: Call, was: Call, now: Call): Edit[] | undefined {
  const [mine, before, after] = [own.value.block, was.value.block, now.value.block];
  if (!mine && !before && !after) return [];
  if (!mine || !before || !after) return undefined;
  const lines = (c: Call, list: readonly Statement[]) => list.map((st) => ({ st, text: c.text.slice(st.span.start, st.span.end).trim() }));
  const [m, b, a] = [lines(own, mine), lines(was, before), lines(now, after)];
  const [said, says] = [new Set(b.map((x) => saying(x.text))), new Set(a.map((x) => saying(x.text)))];
  const gone = b.filter((x) => !says.has(saying(x.text)));
  const fresh = a.filter((x) => !said.has(saying(x.text)));
  const edits: Edit[] = [];
  const used = new Set<Statement>();
  for (const g of gone) {
    const at = m.find((x) => (g.st.name ? x.st.name?.name === g.st.name.name : x.text === g.text));
    if (!at || used.has(at.st)) return undefined;
    used.add(at.st);
    const by = g.st.name && fresh.findIndex((x) => x.st.name?.name === g.st.name!.name);
    const start = at.st.span.start;
    const end = start + at.text.length;
    if (by !== undefined && by >= 0) edits.push({ start, end, text: fresh.splice(by, 1)[0]!.text });
    else {
      // The line goes, with its indent.
      const line = own.text.lastIndexOf('\n', start) + 1;
      const next = own.text.indexOf('\n', end);
      const alone = own.text.slice(line, start).trim() === '' && next >= 0 && own.text.slice(end, next).trim() === '';
      if (!alone) return undefined;
      edits.push({ start: line, end: next + 1, text: '' });
    }
  }
  if (fresh.length === 0) return edits;
  const last = m.at(-1);
  if (!last) return undefined;
  const open = own.text.indexOf('{', own.value.args.at(-1)?.value.span.end ?? own.value.path.at(-1)!.span.end);
  const close = own.value.span.end - 1;
  if (own.text.slice(open, close).includes('\n')) {
    const lastEnd = last.st.span.start + last.text.length;
    const eol = own.text.indexOf('\n', lastEnd);
    // The bracket may stand on the line of the last shape.
    const at = eol >= 0 && eol < close ? eol : lastEnd;
    const indent = /^[ \t]*/.exec(own.text.slice(own.text.lastIndexOf('\n', last.st.span.start) + 1))![0] || '  ';
    edits.push({ start: at, end: at, text: `${fresh.map((x) => `\n${indent}${x.text}`).join('')}${at === lastEnd ? '\n' : ''}` });
    return edits;
  }
  if (edits.length > 0) return undefined;
  return [{ start: open, end: close + 1, text: `{\n${[...m, ...fresh].map((x) => `  ${x.text}\n`).join('')}}` }];
}

/** `ownText` with what changed between the two prints, or undefined when it cannot be said that way. */
export function mergeStep(ownText: string, wasText: string, nowText: string): string | undefined {
  const own = callOf(ownText);
  const was = callOf(wasText);
  const now = callOf(nowText);
  if (!own || !was || !now || functionOf(own) !== functionOf(now) || functionOf(was) !== functionOf(now)) return undefined;
  const [mine, before, after] = [settings(own), settings(was), settings(now)];
  const block = blockEdits(own, was, now);
  if (!block) return undefined;
  const edits: Edit[] = [...block];
  for (const [name, arg] of mine) {
    const b = before.get(name);
    const a = after.get(name);
    // The print leaves out what goes without saying.
    if (!b && !a) continue;
    // A setting that was not in the old print, or the only one: the line is written anew.
    if (!b || (!a && own.value.args.length === 1)) return undefined;
    if (!a) {
      const i = own.value.args.indexOf(arg);
      const startOf = (x: Arg): number => x.name?.span.start ?? x.value.span.start;
      const endOf = (x: Arg): number => x.value.span.start + words(own, x.value).length;
      edits.push(i > 0 ? { start: endOf(own.value.args[i - 1]!), end: endOf(arg), text: '' } : { start: startOf(arg), end: startOf(own.value.args[1]!), text: '' });
      continue;
    }
    const text = merged(own, arg.value, was, b.value, now, a.value);
    const old = words(own, arg.value);
    if (text !== old) edits.push({ start: arg.value.span.start, end: arg.value.span.start + old.length, text });
  }
  const added = [...after].filter(([name, a]) => !mine.has(name) && (!before.has(name) || words(was, before.get(name)!.value) !== words(now, a.value)));
  if (added.some(([, a]) => !a.name)) return undefined;
  if (added.length > 0) {
    const last = own.value.args.at(-1);
    if (!last) return undefined;
    const at = last.value.span.start + words(own, last.value).length;
    edits.push({ start: at, end: at, text: added.map(([name, a]) => `, ${name}: ${words(now, a.value)}`).join('') });
  }
  if (headOf(was) !== headOf(now)) edits.push({ start: 0, end: own.value.span.start, text: headOf(now) });
  return edits.sort((x, y) => y.start - x.start || y.end - x.end).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), ownText);
}

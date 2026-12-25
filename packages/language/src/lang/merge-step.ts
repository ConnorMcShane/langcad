// A step that was changed in the app keeps the words it was written in. The step is printed as it was and as it is now. Where the
// two prints agree nothing was changed, so the program's own text stays, such as hole(marks) for every mark of a sketch. Where they
// do not, the new words take the place of the old ones. The caller compiles the result and compares it, so this may give up freely.

import { parseProgram, type Arg, type Statement, type Value } from './syntax';

interface Call {
  readonly text: string;
  readonly statement: Statement;
  readonly value: Value & { t: 'call' };
}

function callOf(text: string): Call | undefined {
  const { statements, diagnostics } = parseProgram(text);
  const s = statements[0];
  if (statements.length !== 1 || diagnostics.length > 0 || s?.kind !== 'step' || s.value.t !== 'call' || s.value.block) return undefined;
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

/** `ownText` with what changed between the two prints, or undefined when it cannot be said that way. */
export function mergeStep(ownText: string, wasText: string, nowText: string): string | undefined {
  const own = callOf(ownText);
  const was = callOf(wasText);
  const now = callOf(nowText);
  if (!own || !was || !now || functionOf(own) !== functionOf(now) || functionOf(was) !== functionOf(now)) return undefined;
  const [mine, before, after] = [settings(own), settings(was), settings(now)];
  const edits: { start: number; end: number; text: string }[] = [];
  for (const [name, arg] of mine) {
    const b = before.get(name);
    const a = after.get(name);
    // The print leaves out what goes without saying.
    if (!b && !a) continue;
    // A setting that is gone, or that was not in the old print: the line is written anew.
    if (!a || !b) return undefined;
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

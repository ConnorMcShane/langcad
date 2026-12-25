// The cleaning step before a build: it puts right what can only mean one thing, and tells what it did. It has no opinion about the part:
// a size or a place is never changed or made up. Each fix is made where the mistake is found, in the compiler.

import { compileProgram } from './compile';
import { nameRepeats, type Renamed } from './repeats';

export interface Tidied {
  readonly source: string;
  readonly renamed: readonly Renamed[];
  /** What was changed, in words. */
  readonly says: readonly string[];
}

/** A fix can bring out the next mistake, which was hidden behind it. */
const ROUNDS = 60;

export function tidyProgram(written: string): Tidied {
  const first = nameRepeats(written);
  let source = first.source;
  const says: string[] = [];
  let errors = compileProgram(source).diagnostics.filter((d) => d.severity === 'error');
  for (let round = 0; round < ROUNDS; round++) {
    const fix = errors.find((d) => d.fix)?.fix;
    if (!fix) break;
    let next = source;
    for (const e of [...fix.edits].sort((a, b) => b.span.start - a.span.start)) next = next.slice(0, e.span.start) + e.text + next.slice(e.span.end);
    if (next === source) break;
    source = next;
    says.push(fix.says);
    errors = compileProgram(source).diagnostics.filter((d) => d.severity === 'error');
  }
  return { source, renamed: first.renamed, says };
}

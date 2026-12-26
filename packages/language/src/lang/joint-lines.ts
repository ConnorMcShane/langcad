// Reads and writes the joints of a program as lines: one hinge, slider, attach or gears line for each. A joint makes no step in the
// history, so a window that makes one changes the text itself (ADR-022). Everything else in the text stays as it was written.
import type { Id } from '../schema/types';
import { compileProgram } from './compile';
import { mergeStep } from './merge-step';
import { parseProgram, quoteName, type SourceSpan } from './syntax';

export type JointKind = 'hinge' | 'slider' | 'attach' | 'gears' | 'rests';

/** A joint as it is written. The settings are text: a parameter stays a parameter. */
export interface JointLine {
  readonly id: Id;
  readonly kind: JointKind;
  /** The part that moves. For gears: the one that is turned. */
  readonly body: Id;
  /** What holds it, or the gear that it drives. */
  readonly other?: Id;
  readonly axis?: string;
  readonly at?: string;
  readonly from?: string;
  readonly to?: string;
}

/** The joints that have a line of their own, in their order. */
export function jointLines(source: string): (JointLine & { readonly span: SourceSpan })[] {
  const joints = new Map(compileProgram(source).joints.map((j) => [j.id, j]));
  return parseProgram(source).statements.flatMap((st) => {
    const j = st.name && joints.get(st.name.name);
    if (!j || st.value.t !== 'call') return [];
    const args = st.value.args;
    const said = (...names: string[]): string | undefined => {
      const v = args.find((a) => a.name && names.includes(a.name.name))?.value.span;
      return v && source.slice(v.start, v.end);
    };
    const texts = { axis: said('axis', 'along'), at: said('at'), from: said('from'), to: j.kind === 'fixed' ? undefined : said('to') };
    // On a motor the axis may be left out: the line then has that of its shaft.
    if ((j.kind === 'hinge' || j.kind === 'closes') && !texts.axis && j.axis.kind === 'ref' && j.axis.ref.kind === 'originAxis') {
      texts.axis = `${j.axis.against ? '-' : ''}${j.axis.ref.axis}`;
      if (j.axis.at) texts.at = `(${j.axis.at.map((x) => `${Number(x.toFixed(4)) + 0}`).join(', ')})`;
    }
    const set = Object.fromEntries(Object.entries(texts).filter(([, v]) => v !== undefined));
    const who = j.kind === 'gears' ? { body: j.by, other: j.body } : { body: j.body, ...(j.on !== undefined ? { other: j.on } : {}) };
    return [{ id: j.id, kind: j.kind === 'fixed' ? ('attach' as const) : j.kind === 'closes' ? ('hinge' as const) : j.kind, ...who, ...set, span: st.span }];
  });
}

export function printJoint(j: JointLine): string {
  const [body, other] = [quoteName(j.body), j.other === undefined ? undefined : quoteName(j.other)];
  const args =
    j.kind === 'gears' ? [body, other]
    : j.kind === 'attach' ? [body, other && `to: ${other}`]
    : j.kind === 'rests' ? [body, `on: ${other}`]
    : [body, other && `on: ${other}`, `${j.kind === 'hinge' ? 'axis' : 'along'}: ${j.axis}`, j.kind === 'hinge' && j.at && `at: ${j.at}`, j.from && `from: ${j.from}`, j.to && `to: ${j.to}`];
  return `${quoteName(j.id)} = ${j.kind}(${args.filter(Boolean).join(', ')})`;
}

/**
 * The program with a joint added at its end, or in the place of the joint `instead`. With `was`, what a window makes of that joint when
 * nothing is changed in it, the line keeps the words it was written in and only the settings that differ are replaced. So a hinge on
 * a motor still takes its axis from the shaft.
 */
export function withJoint(source: string, j: JointLine, instead?: Id, was?: JointLine): string {
  const old = instead === undefined ? undefined : jointLines(source).find((x) => x.id === instead);
  if (old) return source.slice(0, old.span.start) + ((was && inOwnWords(source.slice(old.span.start, old.span.end).trimEnd(), was, j)) ?? printJoint(j)) + source.slice(old.span.end);
  return `${source.trimEnd()}\n${printJoint(j)}\n`;
}

function inOwnWords(own: string, was: JointLine, now: JointLine): string | undefined {
  if (printJoint(was) === printJoint(now)) return own;
  // An axis that was left out comes from a motor. Another axis or place is then written in full.
  const said = /\b(axis|along)\s*:/.test(own);
  if (was.kind !== now.kind || (!said && (was.axis !== now.axis || was.at !== now.at || was.other !== now.other))) return undefined;
  return mergeStep(own, printJoint(was), printJoint(now));
}

export function withoutJoint(source: string, id: Id): string {
  const span = jointLines(source).find((x) => x.id === id)?.span;
  if (!span) return source;
  const start = source.lastIndexOf('\n', span.start - 1) + 1;
  const end = source.indexOf('\n', span.end);
  const alone = source.slice(start, span.start).trim() === '' && source.slice(span.end, end < 0 ? undefined : end).trim() === '';
  return alone ? source.slice(0, start) + (end < 0 ? '' : source.slice(end + 1)) : source.slice(0, span.start) + source.slice(span.end);
}

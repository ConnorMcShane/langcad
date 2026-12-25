// The CAD language, surface syntax (ADR-019). Text in, a syntax tree with exact source positions out. No evaluation happens here
// and nothing is executed: a program is data. One statement is one step of the feature history.
//
//   program    := statement*
//   statement  := 'param' NAME '=' value (',' NAME ':' value)*
//               | (NAME STRING? '=')? value
//   value      := STRING | '[' value,* ']' | '(' value ',' value,* ')' | path ('(' arg,* ')')? block? | EXPRESSION
//   arg        := (NAME ':')? value
//   block      := '{' statement* '}'
//   path       := NAME ('.' NAME)*
//
// A NAME is an identifier, or any text in backticks. '#' and '//' start a comment. A statement ends at the end of its line, except
// inside brackets. After an error the parser goes on at the next statement, so one pass reports every broken line.

import { FUNCTION_NAMES } from '../expr/ast';

export interface SourceSpan {
  readonly start: number;
  readonly end: number;
}

export interface Diag {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly message: string;
  readonly span: SourceSpan;
  readonly hint?: string;
  /** How to put it right, only when the text can mean one thing. `tidyProgram` applies it and tells what it did. */
  readonly fix?: Fix;
}

export interface Fix {
  readonly edits: readonly { readonly span: SourceSpan; readonly text: string }[];
  readonly says: string;
}

export interface NameTok {
  readonly name: string;
  readonly span: SourceSpan;
}

export interface Arg {
  readonly name?: NameTok;
  readonly value: Value;
}

export type Value =
  | { readonly t: 'str'; readonly value: string; readonly span: SourceSpan }
  | { readonly t: 'list'; readonly items: readonly Value[]; readonly span: SourceSpan }
  | { readonly t: 'tuple'; readonly items: readonly Value[]; readonly span: SourceSpan }
  | { readonly t: 'call'; readonly path: readonly NameTok[]; readonly args: readonly Arg[]; readonly block?: readonly Statement[]; readonly span: SourceSpan }
  | { readonly t: 'ref'; readonly path: readonly NameTok[]; readonly span: SourceSpan }
  | { readonly t: 'expr'; readonly text: string; readonly span: SourceSpan };

export interface Statement {
  readonly kind: 'param' | 'step';
  readonly name?: NameTok;
  readonly title?: string;
  readonly value: Value;
  /** Only on `param`: the settings after the value. */
  readonly settings: readonly Arg[];
  /** From the first character of the statement to its last. */
  readonly span: SourceSpan;
  /** From the end of the previous statement: its comments and blank lines belong to this statement. */
  readonly fullStart: number;
}

export interface Program {
  readonly statements: readonly Statement[];
  readonly diagnostics: readonly Diag[];
  /** Where the last statement ends. Text after it is a trailing comment. */
  readonly end: number;
}

class SyntaxFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly span: SourceSpan,
    readonly hint?: string,
    readonly fix?: Fix,
  ) {
    super(message);
  }
}

const IDENT = /[A-Za-z_][A-Za-z0-9_]*/y;
const LOOPS: ReadonlySet<string> = new Set(['for', 'while', 'if', 'else', 'def', 'function', 'let', 'const', 'var']);
/** Words of other languages before a name. */
const DECLARES: ReadonlySet<string> = new Set(['let', 'const', 'var']);
const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

class Parser {
  private i = 0;
  readonly diags: Diag[] = [];
  constructor(private readonly s: string) {}

  /** Skips spaces and comments, and line ends too when `lines` is set. */
  private skip(lines: boolean): void {
    for (;;) {
      const c = this.s[this.i];
      if (c === ' ' || c === '\t' || c === '\r' || (lines && (c === '\n' || c === ';'))) this.i++;
      else if (c === '#' || (c === '/' && this.s[this.i + 1] === '/')) while (this.i < this.s.length && this.s[this.i] !== '\n') this.i++;
      else return;
    }
  }

  private fail(code: string, message: string, start = this.i, end = Math.max(start + 1, this.i), hint?: string, fix?: Fix): never {
    throw new SyntaxFailure(code, message, { start, end: Math.min(Math.max(end, start), this.s.length) }, hint, fix);
  }

  private shown(): string {
    const c = this.s[this.i];
    return c === undefined ? 'the end of the program' : c === '\n' ? 'the end of the line' : `'${c}'`;
  }

  private name(): NameTok | undefined {
    const start = this.i;
    if (this.s[start] === '`') {
      const end = this.s.indexOf('`', start + 1);
      if (end < 0 || this.s.slice(start, end).includes('\n')) this.fail('SYNTAX', 'a name in backticks is not closed');
      this.i = end + 1;
      return { name: this.s.slice(start + 1, end), span: { start, end: this.i } };
    }
    IDENT.lastIndex = start;
    const m = IDENT.exec(this.s);
    if (!m) return undefined;
    this.i += m[0].length;
    return { name: m[0], span: { start, end: this.i } };
  }

  private path(): NameTok[] | undefined {
    const save = this.i;
    const first = this.name();
    if (!first) return undefined;
    const out = [first];
    while (this.s[this.i] === '.') {
      this.i++;
      const n = this.name();
      if (!n) {
        this.i = save;
        return undefined;
      }
      out.push(n);
    }
    return out;
  }

  private string(): { value: string; span: SourceSpan } {
    const start = this.i;
    let j = start + 1;
    while (j < this.s.length && this.s[j] !== '"') {
      if (this.s[j] === '\n') break;
      j += this.s[j] === '\\' ? 2 : 1;
    }
    if (this.s[j] !== '"') this.fail('SYNTAX', 'the text is not closed: a " is missing', start, j);
    this.i = j + 1;
    try {
      return { value: JSON.parse(this.s.slice(start, this.i)) as string, span: { start, end: this.i } };
    } catch {
      return this.fail('SYNTAX', 'the text has an escape that is not valid', start, this.i);
    }
  }

  /** Whether the bracket at the cursor holds a comma at its own level: a tuple, not a bracketed expression. */
  private isTuple(): boolean {
    let depth = 0;
    for (let j = this.i; j < this.s.length; j++) {
      const c = this.s[j]!;
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        if (--depth === 0) return false;
      } else if (c === ',' && depth === 1) return true;
      else if (c === '#') while (j < this.s.length && this.s[j] !== '\n') j++;
    }
    return false;
  }

  private items(close: string, open: number): Value[] {
    const out: Value[] = [];
    this.i++;
    for (;;) {
      this.skip(true);
      if (this.s[this.i] === close) {
        this.i++;
        return out;
      }
      if (this.i >= this.s.length) this.fail('SYNTAX', `this '${this.s[open]}' is never closed`, open, open + 1, `Add a '${close}'.`);
      out.push(this.value(true));
      this.skip(true);
      if (this.s[this.i] === ',') this.i++;
      else if (this.s[this.i] !== close) this.fail('SYNTAX', `expected ',' or '${close}' but found ${this.shown()}`);
    }
  }

  private args(): Arg[] {
    const open = this.i;
    const out: Arg[] = [];
    this.i++;
    for (;;) {
      this.skip(true);
      if (this.s[this.i] === ')') {
        this.i++;
        return out;
      }
      if (this.i >= this.s.length) this.fail('SYNTAX', "this '(' is never closed", open, open + 1, "Add a ')'.");
      out.push(this.arg(true));
      this.skip(true);
      if (this.s[this.i] === ',') this.i++;
      else if (this.s[this.i] !== ')') this.fail('SYNTAX', `expected ',' or ')' but found ${this.shown()}`);
    }
  }

  private arg(inside: boolean): Arg {
    const save = this.i;
    const n = this.name();
    if (n) {
      this.skip(inside);
      const c = this.s[this.i];
      if (c === ':' || (c === '=' && this.s[this.i + 1] !== '=')) {
        this.i++;
        this.skip(inside);
        return { name: n, value: this.value(inside) };
      }
      this.i = save;
    }
    return { value: this.value(inside) };
  }

  /** An expression runs to the next ',', closing bracket or (outside brackets) line end. Its text is checked where it is used. */
  private expression(inside: boolean): Value {
    const start = this.i;
    const stack: string[] = [];
    while (this.i < this.s.length) {
      const c = this.s[this.i]!;
      if (OPEN[c] !== undefined) {
        if (c === '{') break;
        stack.push(OPEN[c]!);
      } else if (c === ')' || c === ']' || c === '}') {
        if (stack.length === 0) break;
        if (stack.pop() !== c) this.fail('SYNTAX', `this '${c}' closes nothing`, this.i, this.i + 1);
      } else if (stack.length === 0 && (c === ',' || c === ';')) break;
      else if (c === '\n' && stack.length === 0 && !inside) break;
      else if (c === '#' || (c === '/' && this.s[this.i + 1] === '/')) break;
      else if (c === '"' || c === '`') break;
      this.i++;
    }
    const raw = this.s.slice(start, this.i);
    const text = raw.trimEnd();
    if (text === '') this.fail('SYNTAX', `expected a value but found ${this.shown()}`);
    return { t: 'expr', text, span: { start, end: start + text.length } };
  }

  private value(inside: boolean): Value {
    const start = this.i;
    const c = this.s[start];
    if (c === '"') {
      const v = this.string();
      return { t: 'str', ...v };
    }
    if (c === '[') return { t: 'list', items: this.items(']', start), span: { start, end: this.i } };
    if (c === '(' && this.isTuple()) return { t: 'tuple', items: this.items(')', start), span: { start, end: this.i } };
    const path = this.path();
    if (path) {
      const afterPath = this.i;
      this.skip(false);
      // floor(x) is a sum; floor alone is a name, and a good one for the bottom of a box.
      const isFunction = path.length === 1 && FUNCTION_NAMES.has(path[0]!.name) && this.s[start] !== '`' && this.s[this.i] === '(';
      if (this.s[this.i] === '(' && !isFunction) {
        const args = this.args();
        const end = this.i;
        this.skip(false);
        if (this.s[this.i] === '{') {
          const block = this.block();
          return { t: 'call', path, args, block, span: { start, end: this.i } };
        }
        this.i = end;
        return { t: 'call', path, args, span: { start, end } };
      }
      if (this.s[this.i] === '{' && !isFunction) {
        const block = this.block();
        return { t: 'call', path, args: [], block, span: { start, end: this.i } };
      }
      this.skip(inside);
      const d = this.s[this.i];
      if (!isFunction && (d === undefined || d === ',' || d === ')' || d === ']' || d === '}' || d === '\n' || d === ';')) {
        this.i = afterPath;
        return { t: 'ref', path, span: { start, end: afterPath } };
      }
      this.i = start;
    }
    return this.expression(inside);
  }

  private block(): Statement[] {
    const open = this.i;
    this.i++;
    const out = this.statements('}');
    if (this.s[this.i] !== '}') {
      const end = this.indentedEnd(open + 1, open);
      const fix = end === undefined ? undefined : { edits: [{ span: { start: end, end }, text: `\n${this.indentAt(open)}}` }], says: "a '}' was added after the last indented line" };
      this.fail('SYNTAX', "this '{' is never closed", open, open + 1, "Add a '}' on its own line.", fix);
    }
    this.i++;
    return out;
  }

  /** The spaces that the line of `at` starts with. */
  private indentAt(at: number): string {
    return /^[ \t]*/.exec(this.s.slice(this.s.lastIndexOf('\n', at - 1) + 1))![0];
  }

  /** Where the lines end that follow `from` and are indented deeper than the line of `at`. Undefined when there are none. */
  private indentedEnd(from: number, at: number): number | undefined {
    const outer = this.indentAt(at).length;
    if (this.s.slice(from).split('\n', 1)[0]!.replace(/(#|\/\/).*/, '').trim() !== '') return undefined;
    let end: number | undefined;
    for (let nl = this.s.indexOf('\n', from); nl >= 0; ) {
      const next = this.s.indexOf('\n', nl + 1);
      const line = this.s.slice(nl + 1, next < 0 ? this.s.length : next);
      if (line.trim() !== '') {
        if (/^[ \t]*/.exec(line)![0].length <= outer) break;
        end = nl + 1 + line.trimEnd().length;
      }
      nl = next;
    }
    return end;
  }

  /** A sketch whose shapes are only indented below it, with or without a ':' at `at`. It can mean one thing. */
  private missingBraces(start: number, at: number, colon: boolean): void {
    const end = this.indentedEnd(at + (colon ? 1 : 0), start);
    if (end === undefined) return;
    this.fail('NO_BLOCK', 'the shapes of a sketch stand in { }', at, at + 1, "Write '{' at the end of this line, and '}' on its own line after the last shape.", {
      edits: [{ span: { start: at, end: at + (colon ? 1 : 0) }, text: ' {' }, { span: { start: end, end }, text: `\n${this.indentAt(start)}}` }],
      says: '{ } were put around the indented shapes of a sketch',
    });
  }

  private statement(fullStart: number): Statement {
    const start = this.i;
    let name: NameTok | undefined;
    let title: string | undefined;
    let kind: 'param' | 'step' = 'step';
    const first = this.name();
    if (first?.name === 'param' && this.s[start] !== '`' && /[ \t]/.test(this.s[this.i] ?? '')) {
      kind = 'param';
      this.skip(false);
      name = this.name();
      if (!name) this.fail('SYNTAX', `expected a parameter name but found ${this.shown()}`, this.i, this.i + 1, 'Write: param width = 40 mm');
    } else if (first && DECLARES.has(first.name) && /^[ \t]+[A-Za-z_][A-Za-z0-9_]*\s*=/.test(this.s.slice(this.i))) {
      this.fail('SYNTAX', `a step needs no '${first.name}'`, start, this.i, 'Write only: name = ...', { edits: [{ span: { start, end: this.i + /^[ \t]+/.exec(this.s.slice(this.i))![0].length }, text: '' }], says: `the word '${first.name}' was removed` });
    } else if (first && LOOPS.has(first.name) && /[ \t]/.test(this.s[this.i] ?? '') && !/^\s*=/.test(this.s.slice(this.i))) {
      this.fail('NO_LOOPS', `the language has no '${first.name}'`, start, this.i, 'To repeat a shape, write grid(...) or ring(...) in a sketch. To repeat a step, use linear_pattern, circular_pattern or mirror. Otherwise write each one out.');
    } else if (first) {
      this.skip(false);
      let save = this.i;
      if (this.s[this.i] === '"') {
        title = this.string().value;
        this.skip(false);
        save = this.i;
      }
      if (this.s[this.i] === '=') name = first;
      else if (title !== undefined) this.fail('SYNTAX', `expected '=' after the title but found ${this.shown()}`, save, save + 1);
      else this.i = start;
    }
    if (name) {
      this.skip(false);
      if (this.s[this.i] !== '=') this.fail('SYNTAX', `expected '=' after '${name.name}' but found ${this.shown()}`);
      this.i++;
      this.skip(false);
    }
    const value = this.value(false);
    const settings: Arg[] = [];
    let end = this.i;
    this.skip(false);
    while (kind === 'param' && this.s[this.i] === ',') {
      this.i++;
      this.skip(true);
      settings.push(this.arg(false));
      end = this.i;
      this.skip(false);
    }
    const c = this.s[this.i];
    const bare = kind === 'step' && value.t === 'call' && !value.block;
    if (bare && value.path[0]!.name === 'sketch' && (c === ':' || c === '\n')) this.missingBraces(start, c === ':' ? this.i : end, c === ':');
    if (bare && c === ':' && /^:\s*\{/.test(this.s.slice(this.i))) {
      this.fail('SYNTAX', "no ':' stands before a '{'", this.i, this.i + 1, "Leave the ':' out: s = sketch(on: XY) { ... }", { edits: [{ span: { start: this.i, end: this.i + /^:\s*/.exec(this.s.slice(this.i))![0].length }, text: this.s[this.i - 1] === ' ' ? '' : ' ' }], says: "a ':' before '{' was removed" });
    }
    if (c === ',') {
      const rest = this.s.slice(this.i + 1);
      const text = /^\s*(\n|\}|$|#|\/\/)/.test(rest) ? '' : /^[ \t]*[A-Za-z_][A-Za-z0-9_]*\s*=[^=]/.test(rest) ? ';' : undefined;
      this.fail('SYNTAX', "no ',' stands after a step", this.i, this.i + 1, 'Write one step per line, without a comma.', text === undefined ? undefined : { edits: [{ span: { start: this.i, end: this.i + 1 }, text }], says: 'a comma after a step was removed' });
    }
    if (c !== undefined && c !== '\n' && c !== '}' && c !== ';') this.fail('SYNTAX', `unexpected ${this.shown()} after the end of this step`, this.i, this.i + 1, 'Write one step per line.');
    return { kind, ...(name ? { name } : {}), ...(title !== undefined ? { title } : {}), value, settings, span: { start, end }, fullStart };
  }

  statements(close?: string): Statement[] {
    const out: Statement[] = [];
    let full = this.i;
    for (;;) {
      this.skip(true);
      if (this.i >= this.s.length || (close !== undefined && this.s[this.i] === close)) return out;
      const start = this.i;
      try {
        const st = this.statement(full);
        out.push(st);
        full = st.span.end;
      } catch (err) {
        if (!(err instanceof SyntaxFailure)) throw err;
        this.diags.push({ severity: 'error', code: err.code, message: err.message, span: err.span, ...(err.hint ? { hint: err.hint } : {}), ...(err.fix ? { fix: err.fix } : {}) });
        this.recover(start);
        full = this.i;
      }
    }
  }

  /** Goes on after the broken statement: past the line end that follows it at its own bracket level, or the next line when brackets do not balance. */
  private recover(start: number): void {
    let depth = 0;
    for (let j = start; j < this.s.length; j++) {
      const c = this.s[j]!;
      if (OPEN[c] !== undefined) depth++;
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) {
          this.i = c === '}' && j > start ? j : j + 1;
          return;
        }
        depth--;
      } else if (c === '\n' && depth === 0) {
        this.i = j;
        return;
      }
    }
    const nl = this.s.indexOf('\n', start);
    this.i = depth > 0 && nl >= 0 ? nl : this.s.length;
  }
}

export function parseProgram(source: string): Program {
  const p = new Parser(source);
  const statements = p.statements();
  return { statements, diagnostics: p.diags, end: statements.at(-1)?.span.end ?? 0 };
}

/** A name as the program writes it: plain when it is an identifier, in backticks otherwise. */
export function quoteName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !FUNCTION_NAMES.has(name) && name !== 'param' ? name : `\`${name}\``;
}

/** 1-based line and column of an offset. */
export function positionOf(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
}

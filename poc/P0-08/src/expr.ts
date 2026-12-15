// Expression language: hand-written tokenizer, precedence-climbing parser and a
// dimension-checked evaluator. No eval, no host access, only whitelisted functions.
//
// Grammar (lowest precedence first):
//   expr        := or ( '?' expr ':' expr )?
//   or          := and ( '||' and )*
//   and         := equality ( '&&' equality )*
//   equality    := relational ( ('==' | '!=') relational )*
//   relational  := additive ( ('<' | '<=' | '>' | '>=') additive )*
//   additive    := term ( ('+' | '-') term )*
//   term        := unary ( ('*' | '/' | '%') unary )*
//   unary       := ('-' | '+' | '!') unary | power
//   power       := primary ( '^' unary )?                 (right associative)
//   primary     := NUMBER UNIT_SUFFIX? | IDENT | IDENT '(' args ')' | '(' expr ')' | 'true' | 'false'
//   UNIT_SUFFIX := UNIT ( '^' INTEGER )?                  (only directly after a NUMBER)

import { ANGLE, DIMENSIONLESS, type Dimension, dimDiv, dimEquals, dimMul, dimPow, formatDimension, isUnitSymbol, UNITS } from './units.ts';

export type Value =
  | { readonly kind: 'num'; readonly value: number; readonly dim: Dimension }
  | { readonly kind: 'bool'; readonly value: boolean };

export interface Span {
  readonly start: number;
  readonly end: number;
}

export type ExprErrorCode =
  | 'PARSE'
  | 'UNKNOWN_IDENTIFIER'
  | 'UNKNOWN_FUNCTION'
  | 'ARITY'
  | 'UNIT_MISMATCH'
  | 'TYPE'
  | 'DIVISION_BY_ZERO'
  | 'NON_FINITE';

export class ExpressionError extends Error {
  readonly code: ExprErrorCode;
  readonly span: Span;
  constructor(code: ExprErrorCode, message: string, span: Span) {
    super(message);
    this.name = 'ExpressionError';
    this.code = code;
    this.span = span;
  }
}

export type Node =
  | { readonly type: 'num'; readonly value: number; readonly dim: Dimension; readonly span: Span }
  | { readonly type: 'bool'; readonly value: boolean; readonly span: Span }
  | { readonly type: 'ident'; readonly name: string; readonly span: Span }
  | { readonly type: 'call'; readonly name: string; readonly args: readonly Node[]; readonly span: Span }
  | { readonly type: 'unary'; readonly op: '-' | '+' | '!'; readonly arg: Node; readonly span: Span }
  | { readonly type: 'binary'; readonly op: string; readonly left: Node; readonly right: Node; readonly span: Span }
  | { readonly type: 'cond'; readonly test: Node; readonly then: Node; readonly else: Node; readonly span: Span };

/** Names that cannot be used for parameters. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set(['pi', 'e', 'true', 'false']);

// ---------- tokenizer ----------

type Tok =
  | { k: 'num'; text: string; value: number; span: Span }
  | { k: 'id'; text: string; span: Span }
  | { k: 'op'; text: string; span: Span }
  | { k: 'eof'; span: Span };

const OPS = ['<=', '>=', '==', '!=', '&&', '||', '+', '-', '*', '/', '%', '^', '(', ')', ',', '?', ':', '<', '>', '!'];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    const start = i;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      const text = m![0];
      i += text.length;
      out.push({ k: 'num', text, value: Number(text), span: { start, end: i } });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      const text = m![0];
      i += text.length;
      out.push({ k: 'id', text, span: { start, end: i } });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      i += op.length;
      out.push({ k: 'op', text: op, span: { start, end: i } });
      continue;
    }
    throw new ExpressionError('PARSE', `unexpected character '${c}'`, { start, end: i + 1 });
  }
  out.push({ k: 'eof', span: { start: src.length, end: src.length } });
  return out;
}

// ---------- parser ----------

class Parser {
  private pos = 0;
  private readonly toks: Tok[];
  constructor(toks: Tok[]) {
    this.toks = toks;
  }

  private peek(): Tok {
    return this.toks[this.pos]!;
  }

  private next(): Tok {
    return this.toks[this.pos++]!;
  }

  private isOp(text: string): boolean {
    const t = this.peek();
    return t.k === 'op' && t.text === text;
  }

  private expectOp(text: string): Tok {
    const t = this.peek();
    if (t.k !== 'op' || t.text !== text) {
      throw new ExpressionError('PARSE', `expected '${text}'`, t.span);
    }
    return this.next();
  }

  parseAll(): Node {
    const node = this.expr();
    const t = this.peek();
    if (t.k !== 'eof') {
      throw new ExpressionError('PARSE', `unexpected '${t.k === 'op' || t.k === 'id' ? t.text : 'input'}'`, t.span);
    }
    return node;
  }

  private expr(): Node {
    const test = this.binaryLevel(0);
    if (this.isOp('?')) {
      this.next();
      const thenNode = this.expr();
      this.expectOp(':');
      const elseNode = this.expr();
      return { type: 'cond', test, then: thenNode, else: elseNode, span: { start: test.span.start, end: elseNode.span.end } };
    }
    return test;
  }

  private static readonly LEVELS: readonly (readonly string[])[] = [
    ['||'],
    ['&&'],
    ['==', '!='],
    ['<', '<=', '>', '>='],
    ['+', '-'],
    ['*', '/', '%'],
  ];

  private binaryLevel(level: number): Node {
    if (level >= Parser.LEVELS.length) return this.unary();
    let left = this.binaryLevel(level + 1);
    const ops = Parser.LEVELS[level]!;
    for (;;) {
      const t = this.peek();
      if (t.k !== 'op' || !ops.includes(t.text)) break;
      this.next();
      const right = this.binaryLevel(level + 1);
      left = { type: 'binary', op: t.text, left, right, span: { start: left.span.start, end: right.span.end } };
    }
    return left;
  }

  private unary(): Node {
    const t = this.peek();
    if (t.k === 'op' && (t.text === '-' || t.text === '+' || t.text === '!')) {
      this.next();
      const arg = this.unary();
      return { type: 'unary', op: t.text, arg, span: { start: t.span.start, end: arg.span.end } };
    }
    return this.power();
  }

  private power(): Node {
    const base = this.primary();
    if (this.isOp('^')) {
      this.next();
      const exp = this.unary();
      return { type: 'binary', op: '^', left: base, right: exp, span: { start: base.span.start, end: exp.span.end } };
    }
    return base;
  }

  private primary(): Node {
    const t = this.next();
    if (t.k === 'num') return this.numberWithUnit(t);
    if (t.k === 'id') {
      if (t.text === 'true' || t.text === 'false') return { type: 'bool', value: t.text === 'true', span: t.span };
      if (this.isOp('(')) {
        this.next();
        const args: Node[] = [];
        if (!this.isOp(')')) {
          args.push(this.expr());
          while (this.isOp(',')) {
            this.next();
            args.push(this.expr());
          }
        }
        const close = this.expectOp(')');
        return { type: 'call', name: t.text, args, span: { start: t.span.start, end: close.span.end } };
      }
      return { type: 'ident', name: t.text, span: t.span };
    }
    if (t.k === 'op' && t.text === '(') {
      const inner = this.expr();
      const close = this.expectOp(')');
      return { ...inner, span: { start: t.span.start, end: close.span.end } };
    }
    if (t.k === 'eof') throw new ExpressionError('PARSE', 'unexpected end of expression', t.span);
    throw new ExpressionError('PARSE', `unexpected '${t.text}'`, t.span);
  }

  private numberWithUnit(t: Extract<Tok, { k: 'num' }>): Node {
    const after = this.peek();
    if (after.k === 'id' && isUnitSymbol(after.text)) {
      this.next();
      let exponent = 1;
      let end = after.span.end;
      if (this.isOp('^')) {
        this.next();
        const e = this.next();
        if (e.k !== 'num' || !Number.isInteger(e.value) || e.value < 1) {
          throw new ExpressionError('PARSE', 'unit exponent must be a positive integer', e.span);
        }
        exponent = e.value;
        end = e.span.end;
      }
      const def = UNITS[after.text]!;
      const dim = dimPow(def.dim, exponent);
      const factor = Math.pow(def.factor, exponent);
      return { type: 'num', value: t.value * factor, dim, span: { start: t.span.start, end } };
    }
    return { type: 'num', value: t.value, dim: DIMENSIONLESS, span: t.span };
  }
}

export function parseExpression(src: string): Node {
  return new Parser(tokenize(src)).parseAll();
}

/** Identifiers the expression reads (excludes function names and built-in constants). */
export function referencedIdentifiers(node: Node, out: Set<string> = new Set()): Set<string> {
  switch (node.type) {
    case 'ident':
      if (!RESERVED_NAMES.has(node.name)) out.add(node.name);
      break;
    case 'call':
      for (const a of node.args) referencedIdentifiers(a, out);
      break;
    case 'unary':
      referencedIdentifiers(node.arg, out);
      break;
    case 'binary':
      referencedIdentifiers(node.left, out);
      referencedIdentifiers(node.right, out);
      break;
    case 'cond':
      referencedIdentifiers(node.test, out);
      referencedIdentifiers(node.then, out);
      referencedIdentifiers(node.else, out);
      break;
    default:
      break;
  }
  return out;
}

// ---------- evaluator ----------

export type Env = ReadonlyMap<string, Value>;

const CONSTANTS: Readonly<Record<string, Value>> = {
  pi: { kind: 'num', value: Math.PI, dim: DIMENSIONLESS },
  e: { kind: 'num', value: Math.E, dim: DIMENSIONLESS },
};

function num(v: Value, span: Span, what: string): { value: number; dim: Dimension } {
  if (v.kind !== 'num') throw new ExpressionError('TYPE', `${what} must be a number`, span);
  return v;
}

function bool(v: Value, span: Span, what: string): boolean {
  if (v.kind !== 'bool') throw new ExpressionError('TYPE', `${what} must be true or false`, span);
  return v.value;
}

function finite(value: number, dim: Dimension, span: Span): Value {
  if (!Number.isFinite(value)) throw new ExpressionError('NON_FINITE', 'result is not a finite number', span);
  return { kind: 'num', value, dim };
}

function sameDimOrThrow(a: { dim: Dimension }, b: { dim: Dimension }, span: Span, op: string): void {
  if (!dimEquals(a.dim, b.dim)) {
    throw new ExpressionError('UNIT_MISMATCH', `cannot ${op} ${formatDimension(a.dim)} and ${formatDimension(b.dim)}`, span);
  }
}

function expectArgs(name: string, args: readonly Node[], min: number, max: number, span: Span): void {
  if (args.length < min || args.length > max) {
    const want = min === max ? `${min}` : `${min}..${max}`;
    throw new ExpressionError('ARITY', `${name} takes ${want} argument(s), got ${args.length}`, span);
  }
}

function callFunction(node: Extract<Node, { type: 'call' }>, env: Env): Value {
  const { name, args, span } = node;
  const ev = (n: Node): Value => evaluate(n, env);
  const numArgs = () => args.map((a) => num(ev(a), a.span, `argument of ${name}`));
  const sameDimArgs = (): { value: number; dim: Dimension }[] => {
    const vals = numArgs();
    for (const v of vals.slice(1)) sameDimOrThrow(vals[0]!, v, span, `compare in ${name}`);
    return vals;
  };
  const dimensionless = (v: { value: number; dim: Dimension }, arg: Node): number => {
    if (!dimEquals(v.dim, DIMENSIONLESS)) throw new ExpressionError('UNIT_MISMATCH', `${name} needs a dimensionless argument`, arg.span);
    return v.value;
  };
  const angleArg = (v: { value: number; dim: Dimension }, arg: Node): number => {
    if (!dimEquals(v.dim, ANGLE)) throw new ExpressionError('UNIT_MISMATCH', `${name} needs an angle (write e.g. 30 deg)`, arg.span);
    return v.value;
  };
  switch (name) {
    case 'min':
    case 'max': {
      expectArgs(name, args, 1, 64, span);
      const vals = sameDimArgs();
      const v = name === 'min' ? Math.min(...vals.map((x) => x.value)) : Math.max(...vals.map((x) => x.value));
      return finite(v, vals[0]!.dim, span);
    }
    case 'abs':
    case 'floor':
    case 'ceil':
    case 'round': {
      expectArgs(name, args, 1, 1, span);
      const [a] = numArgs();
      const f = name === 'abs' ? Math.abs : name === 'floor' ? Math.floor : name === 'ceil' ? Math.ceil : Math.round;
      return finite(f(a!.value), a!.dim, span);
    }
    case 'clamp': {
      expectArgs(name, args, 3, 3, span);
      const [x, lo, hi] = sameDimArgs();
      return finite(Math.min(Math.max(x!.value, lo!.value), hi!.value), x!.dim, span);
    }
    case 'sqrt': {
      expectArgs(name, args, 1, 1, span);
      const [a] = numArgs();
      if (a!.dim.length % 2 !== 0 || a!.dim.angle % 2 !== 0) {
        throw new ExpressionError('UNIT_MISMATCH', `sqrt needs even dimension exponents, got ${formatDimension(a!.dim)}`, span);
      }
      const dim = { length: a!.dim.length / 2, angle: a!.dim.angle / 2 };
      return finite(Math.sqrt(a!.value), dim, span);
    }
    case 'sin':
    case 'cos':
    case 'tan': {
      expectArgs(name, args, 1, 1, span);
      const [a] = numArgs();
      const r = angleArg(a!, args[0]!);
      const f = name === 'sin' ? Math.sin : name === 'cos' ? Math.cos : Math.tan;
      return finite(f(r), DIMENSIONLESS, span);
    }
    case 'asin':
    case 'acos':
    case 'atan': {
      expectArgs(name, args, 1, 1, span);
      const [a] = numArgs();
      const x = dimensionless(a!, args[0]!);
      const f = name === 'asin' ? Math.asin : name === 'acos' ? Math.acos : Math.atan;
      return finite(f(x), ANGLE, span);
    }
    case 'atan2': {
      expectArgs(name, args, 2, 2, span);
      const [y, x] = sameDimArgs();
      return finite(Math.atan2(y!.value, x!.value), ANGLE, span);
    }
    case 'exp':
    case 'ln':
    case 'log': {
      expectArgs(name, args, 1, 1, span);
      const [a] = numArgs();
      const x = dimensionless(a!, args[0]!);
      const f = name === 'exp' ? Math.exp : name === 'ln' ? Math.log : Math.log10;
      return finite(f(x), DIMENSIONLESS, span);
    }
    default:
      throw new ExpressionError('UNKNOWN_FUNCTION', `unknown function '${name}'`, span);
  }
}

export function evaluate(node: Node, env: Env): Value {
  switch (node.type) {
    case 'num':
      return { kind: 'num', value: node.value, dim: node.dim };
    case 'bool':
      return { kind: 'bool', value: node.value };
    case 'ident': {
      const c = CONSTANTS[node.name];
      if (c) return c;
      const v = env.get(node.name);
      if (!v) throw new ExpressionError('UNKNOWN_IDENTIFIER', `unknown name '${node.name}'`, node.span);
      return v;
    }
    case 'call':
      return callFunction(node, env);
    case 'unary': {
      const v = evaluate(node.arg, env);
      if (node.op === '!') return { kind: 'bool', value: !bool(v, node.arg.span, 'operand of !') };
      const n = num(v, node.arg.span, 'operand of unary ' + node.op);
      return { kind: 'num', value: node.op === '-' ? -n.value : n.value, dim: n.dim };
    }
    case 'cond': {
      const t = bool(evaluate(node.test, env), node.test.span, 'condition');
      const a = evaluate(node.then, env);
      const b = evaluate(node.else, env);
      if (a.kind !== b.kind) throw new ExpressionError('TYPE', 'both branches of ?: must have the same type', node.span);
      if (a.kind === 'num' && b.kind === 'num') sameDimOrThrow(a, b, node.span, 'choose between');
      return t ? a : b;
    }
    case 'binary':
      return evaluateBinary(node, env);
  }
}

function evaluateBinary(node: Extract<Node, { type: 'binary' }>, env: Env): Value {
  const { op, span } = node;
  if (op === '&&' || op === '||') {
    const l = bool(evaluate(node.left, env), node.left.span, `left of ${op}`);
    // Short-circuit: the right side is not evaluated when it is not needed.
    if (op === '&&' && !l) return { kind: 'bool', value: false };
    if (op === '||' && l) return { kind: 'bool', value: true };
    return { kind: 'bool', value: bool(evaluate(node.right, env), node.right.span, `right of ${op}`) };
  }
  const lv = evaluate(node.left, env);
  const rv = evaluate(node.right, env);
  if (op === '==' || op === '!=') {
    let eq: boolean;
    if (lv.kind === 'bool' && rv.kind === 'bool') eq = lv.value === rv.value;
    else {
      const a = num(lv, node.left.span, 'operand');
      const b = num(rv, node.right.span, 'operand');
      sameDimOrThrow(a, b, span, 'compare');
      eq = a.value === b.value;
    }
    return { kind: 'bool', value: op === '==' ? eq : !eq };
  }
  const a = num(lv, node.left.span, `left of ${op}`);
  const b = num(rv, node.right.span, `right of ${op}`);
  switch (op) {
    case '+':
    case '-':
      sameDimOrThrow(a, b, span, op === '+' ? 'add' : 'subtract');
      return finite(op === '+' ? a.value + b.value : a.value - b.value, a.dim, span);
    case '*':
      return finite(a.value * b.value, dimMul(a.dim, b.dim), span);
    case '/':
      if (b.value === 0) throw new ExpressionError('DIVISION_BY_ZERO', 'division by zero', node.right.span);
      return finite(a.value / b.value, dimDiv(a.dim, b.dim), span);
    case '%':
      sameDimOrThrow(a, b, span, 'take remainder of');
      if (b.value === 0) throw new ExpressionError('DIVISION_BY_ZERO', 'remainder by zero', node.right.span);
      return finite(a.value % b.value, a.dim, span);
    case '^': {
      if (!dimEquals(b.dim, DIMENSIONLESS)) throw new ExpressionError('UNIT_MISMATCH', 'exponent must be dimensionless', node.right.span);
      const n = b.value;
      if (!Number.isInteger(n) && !dimEquals(a.dim, DIMENSIONLESS)) {
        throw new ExpressionError('UNIT_MISMATCH', 'a fractional power needs a dimensionless base', node.right.span);
      }
      const dim = dimEquals(a.dim, DIMENSIONLESS) ? DIMENSIONLESS : dimPow(a.dim, n);
      return finite(Math.pow(a.value, n), dim, span);
    }
    case '<':
    case '<=':
    case '>':
    case '>=': {
      sameDimOrThrow(a, b, span, 'compare');
      const r =
        op === '<' ? a.value < b.value : op === '<=' ? a.value <= b.value : op === '>' ? a.value > b.value : a.value >= b.value;
      return { kind: 'bool', value: r };
    }
    default:
      throw new ExpressionError('PARSE', `unknown operator ${op}`, span);
  }
}

/** Convenience: evaluate and require a numeric result of the given dimension. */
export function evaluateQuantity(src: string, env: Env, expected?: Dimension): { value: number; dim: Dimension } {
  const ast = parseExpression(src);
  const v = evaluate(ast, env);
  if (v.kind !== 'num') throw new ExpressionError('TYPE', 'expression must be a number', ast.span);
  if (expected && !dimEquals(v.dim, expected)) {
    throw new ExpressionError('UNIT_MISMATCH', `expected ${formatDimension(expected)}, got ${formatDimension(v.dim)}`, ast.span);
  }
  return { value: v.value, dim: v.dim };
}


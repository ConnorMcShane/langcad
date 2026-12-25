// Dimension-checked evaluator. Only the whitelisted functions and constants are reachable.
// Mixed-dimension arithmetic is UNIT_MISMATCH. Every error carries the span of the node that
// failed, so the UI can point at the exact token.

import { ExpressionError, type Node } from './ast';
import { parseExpression } from './parse';
import { ANGLE, DIMENSIONLESS, dimDiv, dimEquals, dimMul, dimPow, type Dimension, formatDimension, LENGTH } from './units';
import type { Span } from '../core/diagnostics';

export type Value =
  | { readonly kind: 'num'; readonly value: number; readonly dim: Dimension }
  | { readonly kind: 'bool'; readonly value: boolean };

export type Env = ReadonlyMap<string, Value>;

export interface Quantity {
  readonly value: number;
  readonly dim: Dimension;
}

/**
 * How much wider a hole is than what goes into it, in mm over the whole width, for parts from a home 3D printer. Words in place of a
 * number: `diameter: pin + sliding`. A printer that prints tighter needs a param of its own.
 */
export const FITS = { tight: 0.1, sliding: 0.3, loose: 0.5 } as const;

const CONSTANTS: Readonly<Record<string, Value>> = {
  ...Object.fromEntries(Object.entries(FITS).map(([k, value]) => [k, { kind: 'num', value, dim: LENGTH } as const])),
  pi: { kind: 'num', value: Math.PI, dim: DIMENSIONLESS },
  e: { kind: 'num', value: Math.E, dim: DIMENSIONLESS },
};

function asNum(v: Value, span: Span, what: string): Quantity {
  if (v.kind !== 'num') throw new ExpressionError('TYPE', `${what} must be a number`, span);
  return v;
}

function asBool(v: Value, span: Span, what: string): boolean {
  if (v.kind !== 'bool') throw new ExpressionError('TYPE', `${what} must be true or false`, span);
  return v.value;
}

function finite(value: number, dim: Dimension, span: Span): Value {
  if (!Number.isFinite(value)) throw new ExpressionError('NON_FINITE', 'result is not a finite number', span);
  return { kind: 'num', value, dim };
}

function sameDimOrThrow(a: Quantity, b: Quantity, span: Span, op: string): void {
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
  const numArgs = (): Quantity[] => args.map((a) => asNum(evaluate(a, env), a.span, `argument of ${name}`));
  const sameDimArgs = (): Quantity[] => {
    const vals = numArgs();
    for (const v of vals.slice(1)) sameDimOrThrow(vals[0]!, v, span, `compare in ${name}`);
    return vals;
  };
  const dimensionless = (v: Quantity, arg: Node): number => {
    if (!dimEquals(v.dim, DIMENSIONLESS)) throw new ExpressionError('UNIT_MISMATCH', `${name} needs a dimensionless argument`, arg.span);
    return v.value;
  };
  const angleArg = (v: Quantity, arg: Node): number => {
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
      return finite(Math.sqrt(a!.value), { length: a!.dim.length / 2, angle: a!.dim.angle / 2 }, span);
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

function evaluateBinary(node: Extract<Node, { type: 'binary' }>, env: Env): Value {
  const { op, span } = node;
  if (op === '&&' || op === '||') {
    const l = asBool(evaluate(node.left, env), node.left.span, `left of ${op}`);
    // Short-circuit: the right side is not evaluated when it is not needed.
    if (op === '&&' && !l) return { kind: 'bool', value: false };
    if (op === '||' && l) return { kind: 'bool', value: true };
    return { kind: 'bool', value: asBool(evaluate(node.right, env), node.right.span, `right of ${op}`) };
  }
  const lv = evaluate(node.left, env);
  const rv = evaluate(node.right, env);
  if (op === '==' || op === '!=') {
    let eq: boolean;
    if (lv.kind === 'bool' && rv.kind === 'bool') {
      eq = lv.value === rv.value;
    } else {
      const a = asNum(lv, node.left.span, 'operand');
      const b = asNum(rv, node.right.span, 'operand');
      sameDimOrThrow(a, b, span, 'compare');
      eq = a.value === b.value;
    }
    return { kind: 'bool', value: op === '==' ? eq : !eq };
  }
  const a = asNum(lv, node.left.span, `left of ${op}`);
  const b = asNum(rv, node.right.span, `right of ${op}`);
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

/**
 * Evaluates a syntax tree in an environment of named values. A numeric result that is not finite
 * (overflow, or a division that produced infinity) is NON_FINITE, at the span of the node.
 */
export function evaluate(node: Node, env: Env): Value {
  const v = evaluateNode(node, env);
  if (v.kind === 'num' && !Number.isFinite(v.value)) throw new ExpressionError('NON_FINITE', 'result is not a finite number', node.span);
  return v;
}

function evaluateNode(node: Node, env: Env): Value {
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
      if (node.op === '!') return { kind: 'bool', value: !asBool(v, node.arg.span, 'operand of !') };
      const n = asNum(v, node.arg.span, `operand of unary ${node.op}`);
      return { kind: 'num', value: node.op === '-' ? -n.value : n.value, dim: n.dim };
    }
    case 'cond': {
      const t = asBool(evaluate(node.test, env), node.test.span, 'condition');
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

/** Parses and evaluates source text. */
export function evaluateSource(src: string, env: Env): Value {
  return evaluate(parseExpression(src), env);
}

/** Parses and evaluates, and requires a number of the expected dimension (when given). */
export function evaluateQuantity(src: string, env: Env, expected?: Dimension): Quantity {
  const ast = parseExpression(src);
  const v = evaluate(ast, env);
  if (v.kind !== 'num') throw new ExpressionError('TYPE', 'expression must be a number', ast.span);
  if (expected && !dimEquals(v.dim, expected)) {
    throw new ExpressionError('UNIT_MISMATCH', `expected ${formatDimension(expected)}, got ${formatDimension(v.dim)}`, ast.span);
  }
  return { value: v.value, dim: v.dim };
}

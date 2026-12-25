// Expression syntax tree and errors. The AST is public so that a generated parser could
// replace the hand-written one without changing the evaluator.

import type { Diagnostic, Span } from '../core/diagnostics';
import { OTHER_UNIT_KINDS, UNITS, type Dimension } from './units';

export type ExprErrorCode =
  | 'PARSE'
  | 'UNKNOWN_IDENTIFIER'
  | 'UNKNOWN_FUNCTION'
  | 'ARITY'
  | 'UNIT_MISMATCH'
  | 'UNKNOWN_UNIT'
  | 'WRONG_UNIT'
  | 'TYPE'
  | 'DIVISION_BY_ZERO'
  | 'NON_FINITE'
  | 'NON_POSITIVE';

/** An expression error with a stable code and the character span that caused it. */
export class ExpressionError extends Error implements Diagnostic {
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

/** Built-in functions. They cannot be used as parameter names. */
export const FUNCTION_NAMES: ReadonlySet<string> = new Set([
  'min',
  'max',
  'abs',
  'floor',
  'ceil',
  'round',
  'clamp',
  'sqrt',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'exp',
  'ln',
  'log',
]);

/** Constants and literals that cannot be used as parameter names. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set(['pi', 'e', 'true', 'false', 'tight', 'sliding', 'loose']);

/**
 * Why a name cannot be a parameter's name, or null when it can. Each reason says what the name is, so the user can
 * choose another: a unit, a function or a constant, or characters an identifier cannot use.
 */
export function parameterNameRefusal(name: string): { code: 'INVALID_NAME' | 'RESERVED_NAME'; message: string } | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return { code: 'INVALID_NAME', message: `'${name}' is not a valid parameter name (letters, digits and underscore; it cannot start with a digit)` };
  }
  if (Object.prototype.hasOwnProperty.call(UNITS, name) || Object.prototype.hasOwnProperty.call(OTHER_UNIT_KINDS, name)) {
    return { code: 'RESERVED_NAME', message: `${name} is a unit name, so it cannot be a parameter name` };
  }
  if (FUNCTION_NAMES.has(name)) return { code: 'RESERVED_NAME', message: `${name} is a function name, so it cannot be a parameter name` };
  if (RESERVED_NAMES.has(name)) return { code: 'RESERVED_NAME', message: `${name} is a constant, so it cannot be a parameter name` };
  return null;
}

/** Whether a name may be used for a parameter: an identifier that is not reserved, a unit or a function. */
export function isValidParameterName(name: string): boolean {
  return parameterNameRefusal(name) === null;
}

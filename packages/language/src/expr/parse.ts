// Hand-written tokenizer and precedence-climbing parser. No eval, no host access.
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
//   power       := primary ( '^' unary )?                  (right associative; -2^2 = -4)
//   primary     := NUMBER UNIT_SUFFIX? | IDENT | IDENT '(' args ')' | '(' expr ')' | 'true' | 'false'
//   UNIT_SUFFIX := UNIT ( '^' INTEGER )?                   (only directly after a NUMBER)

import type { Span } from '../core/diagnostics';
import { ExpressionError, type Node } from './ast';
import { DIMENSIONLESS, dimPow, isUnitSymbol, OTHER_UNIT_KINDS, UNITS } from './units';

type Tok =
  | { readonly k: 'num'; readonly text: string; readonly value: number; readonly span: Span }
  | { readonly k: 'id'; readonly text: string; readonly span: Span }
  | { readonly k: 'op'; readonly text: string; readonly span: Span }
  | { readonly k: 'eof'; readonly span: Span };

const OPS = ['<=', '>=', '==', '!=', '&&', '||', '+', '-', '*', '/', '%', '^', '(', ')', ',', '?', ':', '<', '>', '!'];
const NUMBER_RE = /(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/y;
const IDENT_RE = /[A-Za-z_][A-Za-z0-9_]*/y;

function isDigit(c: string | undefined): boolean {
  return c !== undefined && c >= '0' && c <= '9';
}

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
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
      NUMBER_RE.lastIndex = i;
      const m = NUMBER_RE.exec(src);
      const text = m![0];
      i += text.length;
      const value = Number(text);
      // A literal such as 1e400 is not a number. Refuse it here, where its span is known.
      if (!Number.isFinite(value)) throw new ExpressionError('NON_FINITE', 'number literal is too large', { start, end: i });
      out.push({ k: 'num', text, value, span: { start, end: i } });
      continue;
    }
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_') {
      IDENT_RE.lastIndex = i;
      const text = IDENT_RE.exec(src)![0];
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

const LEVELS: readonly (readonly string[])[] = [['||'], ['&&'], ['==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']];

class Parser {
  private pos = 0;
  constructor(private readonly toks: Tok[]) {}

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
    if (t.k !== 'op' || t.text !== text) throw new ExpressionError('PARSE', `expected '${text}'`, t.span);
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

  private binaryLevel(level: number): Node {
    if (level >= LEVELS.length) return this.unary();
    let left = this.binaryLevel(level + 1);
    const ops = LEVELS[level]!;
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
    // A word after a number that is not a unit of this model: named, so the user learns why it is refused.
    if (after.k === 'id' && !isUnitSymbol(after.text)) {
      const kind = Object.prototype.hasOwnProperty.call(OTHER_UNIT_KINDS, after.text) ? OTHER_UNIT_KINDS[after.text] : undefined;
      if (kind) throw new ExpressionError('WRONG_UNIT', `${after.text} is a ${kind} unit`, after.span);
      throw new ExpressionError('UNKNOWN_UNIT', `${after.text} is not a unit this app knows`, after.span);
    }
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
      return {
        type: 'num',
        value: t.value * Math.pow(def.factor, exponent),
        dim: dimPow(def.dim, exponent),
        span: { start: t.span.start, end },
      };
    }
    return { type: 'num', value: t.value, dim: DIMENSIONLESS, span: t.span };
  }
}

const CACHE_LIMIT = 512;
const parseCache = new Map<string, Node>();

/** Parses an expression. Throws ExpressionError with code PARSE and the span of the bad token. */
export function parseExpression(src: string): Node {
  const hit = parseCache.get(src);
  if (hit) return hit;
  const node = new Parser(tokenize(src)).parseAll();
  if (parseCache.size >= CACHE_LIMIT) parseCache.delete(parseCache.keys().next().value!);
  parseCache.set(src, node);
  return node;
}

import { describe, expect, it } from 'vitest';
import {
  ANGLE,
  DIMENSIONLESS,
  ExpressionError,
  LENGTH,
  type Env,
  type Value,
  evaluate,
  evaluateQuantity,
  parseExpression,
  referencedNames,
  renameIdentifiers,
  identifierUses,
} from '../src/expr';

const env = (entries: Record<string, Value> = {}): Env => new Map(Object.entries(entries));
const num = (value: number, dim = DIMENSIONLESS): Value => ({ kind: 'num', value, dim });
const close = (a: number, b: number, eps = 1e-9): void => {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(eps * Math.max(1, Math.abs(b)));
};

function errorOf(src: string, e: Env = env()): ExpressionError {
  try {
    evaluate(parseExpression(src), e);
  } catch (err) {
    expect(err).toBeInstanceOf(ExpressionError);
    return err as ExpressionError;
  }
  throw new Error(`expected an error for ${src}`);
}

function errorCode(src: string, e: Env = env()): string {
  return errorOf(src, e).code;
}

describe('expressions: units, dimensions and errors', () => {
  it('unit literals are stored in canonical units (mm, rad)', () => {
    close(evaluateQuantity('31.8 mm', env(), LENGTH).value, 31.8);
    close(evaluateQuantity('2 in', env(), LENGTH).value, 50.8);
    close(evaluateQuantity('90 deg', env(), ANGLE).value, Math.PI / 2);
    expect(evaluateQuantity('3 cm^2', env()).value).toBe(300);
  });

  it('a number with no unit is dimensionless and cannot be used as a length', () => {
    expect(errorCode('2 + 3 mm')).toBe('UNIT_MISMATCH');
    expect(errorCode('1 mm + 2 deg')).toBe('UNIT_MISMATCH');
    expect(() => evaluateQuantity('5', env(), LENGTH)).toThrow(ExpressionError);
  });

  it('multiplication and division combine dimensions', () => {
    close(evaluateQuantity('2 mm * 3 mm', env(), { length: 2, angle: 0 }).value, 6);
    close(evaluateQuantity('10 mm / 2 mm', env(), DIMENSIONLESS).value, 5);
  });

  it('derived parameters evaluate through identifiers and functions', () => {
    const e = env({ height: num(20, LENGTH), depth: num(10, LENGTH) });
    close(evaluateQuantity('min(height, depth) / 5', e, LENGTH).value, 2);
    expect(evaluateQuantity('clamp(depth * 3, 0 mm, height)', e, LENGTH).value).toBe(20);
    expect(evaluateQuantity('sqrt(4 mm^2)', env(), LENGTH).value).toBe(2);
  });

  it('trigonometry requires an angle and returns a number', () => {
    close(evaluateQuantity('sin(30 deg)', env(), DIMENSIONLESS).value, 0.5);
    expect(errorCode('sin(1)')).toBe('UNIT_MISMATCH');
    close(evaluateQuantity('atan2(1 mm, 1 mm)', env(), ANGLE).value, Math.PI / 4);
  });

  it('precedence: unary minus binds looser than power, and power is right-associative', () => {
    expect(evaluateQuantity('-2^2', env()).value).toBe(-4);
    expect(evaluateQuantity('2^3^2', env()).value).toBe(512);
    expect(evaluateQuantity('1 + 2 * 3', env()).value).toBe(7);
  });

  it('conditionals need a boolean test and branches of the same dimension', () => {
    const e = env({ w: num(12, LENGTH) });
    expect(evaluateQuantity('w > 10 mm ? 1 mm : 2 mm', e, LENGTH).value).toBe(1);
    expect(errorCode('w ? 1 mm : 2 mm', e)).toBe('TYPE');
    expect(errorCode('true ? 1 mm : true', e)).toBe('TYPE');
    expect(errorCode('true ? 1 mm : 2', e)).toBe('UNIT_MISMATCH');
    expect(errorCode('true ? 1 mm : 2 deg', e)).toBe('UNIT_MISMATCH');
  });

  it('boolean operators short-circuit', () => {
    // The right side would be an unknown name if it were evaluated.
    expect(evaluate(parseExpression('false && nope'), env()).kind).toBe('bool');
    expect(evaluate(parseExpression('true || nope'), env()).kind).toBe('bool');
  });

  it('errors carry a code and a span', () => {
    const unknown = errorOf('1 mm + missing');
    expect(unknown.code).toBe('UNKNOWN_IDENTIFIER');
    expect(unknown.span).toEqual({ start: 7, end: 14 });
    const parse = (() => {
      try {
        parseExpression('1 mm +');
      } catch (err) {
        return err as ExpressionError;
      }
      throw new Error('expected a parse error');
    })();
    expect(parse).toBeInstanceOf(ExpressionError);
    expect(parse.code).toBe('PARSE');
    expect(parse.span.start).toBe(6);
  });

  it('division by zero and non-finite results are errors', () => {
    expect(errorCode('1 mm / 0')).toBe('DIVISION_BY_ZERO');
    expect(errorCode('sqrt(-1 mm^2)')).toBe('NON_FINITE');
    expect(errorCode('nope(1)')).toBe('UNKNOWN_FUNCTION');
    expect(errorCode('min()')).toBe('ARITY');
  });

  it('a unit symbol is only a unit directly after a number, so a parameter named m still works', () => {
    const e = env({ m: num(3, DIMENSIONLESS) });
    expect(evaluateQuantity('m * 2 mm', e, LENGTH).value).toBe(6);
  });

  it('referencedNames skips built-in constants and function names', () => {
    const names = referencedNames('min(width, pi) * sin(angle) + e');
    expect([...names].sort()).toEqual(['angle', 'width']);
  });

  it('the expression language is closed: no property access, no calls to host functions', () => {
    expect(() => parseExpression('constructor.constructor("x")')).toThrow(ExpressionError);
    expect(errorCode('toString(1)')).toBe('UNKNOWN_FUNCTION');
  });

  it('identifier uses carry their spans in the original text', () => {
    const src = 'width * (height + 2)';
    const uses = identifierUses(src);
    expect(uses.map((u) => u.name)).toEqual(['width', 'height']);
    for (const u of uses) expect(src.slice(u.span.start, u.span.end)).toBe(u.name);
  });
});

// ---------- property tests (seeded, so failures reproduce) ----------

/** Mulberry32: a small seeded PRNG. Property tests use fixed seeds so a failure can be replayed. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Gen {
  readonly src: string;
  /** Reference value in mm. */
  readonly mm: number;
}

/** Random length-valued expressions with a reference value computed alongside the source text. */
function genLength(rand: () => number, depth: number): Gen {
  const leaf = (): Gen => {
    const v = Math.round((0.5 + rand() * 49.5) * 100) / 100;
    return { src: `${v} mm`, mm: v };
  };
  if (depth <= 0 || rand() < 0.25) return leaf();
  const pick = Math.floor(rand() * 6);
  const a = genLength(rand, depth - 1);
  const b = genLength(rand, depth - 1);
  switch (pick) {
    case 0:
      return { src: `(${a.src}) + (${b.src})`, mm: a.mm + b.mm };
    case 1:
      return { src: `(${a.src}) - (${b.src})`, mm: a.mm - b.mm };
    case 2: {
      const k = Math.round((0.5 + rand() * 3) * 10) / 10;
      return { src: `(${a.src}) * ${k}`, mm: a.mm * k };
    }
    case 3:
      return { src: `min(${a.src}, ${b.src})`, mm: Math.min(a.mm, b.mm) };
    case 4:
      return { src: `max(${a.src}, ${b.src})`, mm: Math.max(a.mm, b.mm) };
    default:
      return { src: `((${a.src}) > (${b.src})) ? (${a.src}) : (${b.src})`, mm: a.mm > b.mm ? a.mm : b.mm };
  }
}

describe('expressions: properties', () => {
  it('random length expressions evaluate to the reference value, in mm', () => {
    const rand = prng(20261214);
    for (let i = 0; i < 400; i++) {
      const g = genLength(rand, 1 + (i % 4));
      const q = evaluateQuantity(g.src, env(), LENGTH);
      close(q.value, g.mm, 1e-9);
    }
  });

  it('renaming identifiers rewrites every reference and nothing else', () => {
    const rand = prng(7);
    const names = ['alpha', 'beta', 'gamma', 'delta'];
    const renamed = new Map(names.map((n) => [n, `${n}_x`] as const));
    for (let i = 0; i < 200; i++) {
      const pick = () => names[Math.floor(rand() * names.length)]!;
      const src = `min(${pick()}, ${pick()} * 2 mm) + (${pick()} > 1 ? ${pick()} : 0 mm)`;
      const out = renameIdentifiers(src, renamed);
      const before = [...referencedNames(src)].map((n) => renamed.get(n) ?? n).sort();
      expect([...referencedNames(out)].sort()).toEqual([...new Set(before)].sort());
      // Literals and function names are untouched.
      expect(out).toContain('min(');
      expect(out).toContain('2 mm');
    }
  });

  it('a truncated or corrupted expression either parses or reports a span inside the text', () => {
    const rand = prng(99);
    for (let i = 0; i < 300; i++) {
      const g = genLength(rand, 3);
      const cut = Math.floor(rand() * g.src.length);
      const broken = g.src.slice(0, cut) + (rand() < 0.5 ? '@' : '') + g.src.slice(cut + 1);
      try {
        evaluateQuantity(broken, env());
      } catch (err) {
        expect(err).toBeInstanceOf(ExpressionError);
        const e = err as ExpressionError;
        expect(e.span.start).toBeGreaterThanOrEqual(0);
        expect(e.span.end).toBeGreaterThanOrEqual(e.span.start);
        expect(e.span.end).toBeLessThanOrEqual(broken.length);
        expect(['PARSE', 'UNKNOWN_IDENTIFIER', 'UNIT_MISMATCH', 'TYPE', 'UNKNOWN_FUNCTION', 'ARITY', 'DIVISION_BY_ZERO', 'NON_FINITE']).toContain(e.code);
      }
    }
  });
});

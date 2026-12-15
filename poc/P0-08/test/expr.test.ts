import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExpressionError, evaluate, evaluateQuantity, parseExpression, referencedIdentifiers, type Env, type Value } from '../src/expr.ts';
import { ANGLE, DIMENSIONLESS, LENGTH } from '../src/units.ts';

const env = (entries: Record<string, Value> = {}): Env => new Map(Object.entries(entries));
const num = (value: number, dim = DIMENSIONLESS): Value => ({ kind: 'num', value, dim });
const close = (a: number, b: number, eps = 1e-9): void => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function errorCode(src: string, e: Env = env()): string {
  try {
    evaluate(parseExpression(src), e);
  } catch (err) {
    assert.ok(err instanceof ExpressionError, `expected ExpressionError, got ${String(err)}`);
    return err.code;
  }
  assert.fail(`expected an error for ${src}`);
}

test('unit literals are stored in canonical units (mm, rad)', () => {
  const a = evaluateQuantity('31.8 mm', env(), LENGTH);
  close(a.value, 31.8);
  const b = evaluateQuantity('2 in', env(), LENGTH);
  close(b.value, 50.8);
  const c = evaluateQuantity('90 deg', env(), ANGLE);
  close(c.value, Math.PI / 2);
  const d = evaluateQuantity('3 cm^2', env());
  assert.equal(d.value, 300);
});

test('a number with no unit is dimensionless and cannot be used as a length', () => {
  assert.equal(errorCode('2 + 3 mm'), 'UNIT_MISMATCH');
  assert.equal(errorCode('1 mm + 2 deg'), 'UNIT_MISMATCH');
  assert.throws(() => evaluateQuantity('5', env(), LENGTH), (e: unknown) => e instanceof ExpressionError && e.code === 'UNIT_MISMATCH');
});

test('multiplication and division combine dimensions', () => {
  const area = evaluateQuantity('2 mm * 3 mm', env(), { length: 2, angle: 0 });
  close(area.value, 6);
  const ratio = evaluateQuantity('10 mm / 2 mm', env(), DIMENSIONLESS);
  close(ratio.value, 5);
});

test('derived parameters evaluate through identifiers and functions', () => {
  const e = env({ height: num(20, LENGTH), depth: num(10, LENGTH) });
  const r = evaluateQuantity('min(height, depth) / 5', e, LENGTH);
  close(r.value, 2);
  assert.equal(evaluateQuantity('clamp(depth * 3, 0 mm, height)', e, LENGTH).value, 20);
  assert.equal(evaluateQuantity('sqrt(4 mm^2)', env(), LENGTH).value, 2);
});

test('trigonometry requires an angle and returns a number', () => {
  close(evaluateQuantity('sin(30 deg)', env(), DIMENSIONLESS).value, 0.5);
  assert.equal(errorCode('sin(1)'), 'UNIT_MISMATCH');
  close(evaluateQuantity('atan2(1 mm, 1 mm)', env(), ANGLE).value, Math.PI / 4);
});

test('precedence: unary minus binds looser than power, and power is right-associative', () => {
  assert.equal(evaluateQuantity('-2^2', env()).value, -4);
  assert.equal(evaluateQuantity('2^3^2', env()).value, 512);
  assert.equal(evaluateQuantity('1 + 2 * 3', env()).value, 7);
});

test('conditionals need a boolean test and branches of the same dimension', () => {
  const e = env({ w: num(12, LENGTH) });
  assert.equal(evaluateQuantity('w > 10 mm ? 1 mm : 2 mm', e, LENGTH).value, 1);
  assert.equal(errorCode('w ? 1 mm : 2 mm', e), 'TYPE');
  assert.equal(errorCode('true ? 1 mm : true', e), 'TYPE');
  assert.equal(errorCode('true ? 1 mm : 2', e), 'UNIT_MISMATCH');
  assert.equal(errorCode('true ? 1 mm : 2 deg', e), 'UNIT_MISMATCH');
});

test('boolean operators short-circuit', () => {
  // The right side would be an unknown name if it were evaluated.
  assert.equal(evaluate(parseExpression('false && nope'), env()).kind, 'bool');
  assert.equal(evaluate(parseExpression('true || nope'), env()).kind, 'bool');
});

test('errors carry a code and a span', () => {
  try {
    evaluate(parseExpression('1 mm + missing'), env());
    assert.fail('expected an error');
  } catch (err) {
    assert.ok(err instanceof ExpressionError);
    assert.equal(err.code, 'UNKNOWN_IDENTIFIER');
    assert.deepEqual(err.span, { start: 7, end: 14 });
  }
  try {
    parseExpression('1 mm +');
    assert.fail('expected a parse error');
  } catch (err) {
    assert.ok(err instanceof ExpressionError);
    assert.equal(err.code, 'PARSE');
    assert.equal(err.span.start, 6);
  }
});

test('division by zero and non-finite results are errors', () => {
  assert.equal(errorCode('1 mm / 0'), 'DIVISION_BY_ZERO');
  assert.equal(errorCode('sqrt(-1 mm^2)'), 'NON_FINITE');
  assert.equal(errorCode('nope(1)'), 'UNKNOWN_FUNCTION');
  assert.equal(errorCode('min()'), 'ARITY');
});

test('a unit symbol is only a unit directly after a number, so a parameter named m still works', () => {
  const e = env({ m: num(3, DIMENSIONLESS) });
  assert.equal(evaluateQuantity('m * 2 mm', e, LENGTH).value, 6);
});

test('referencedIdentifiers skips built-in constants and function names', () => {
  const names = referencedIdentifiers(parseExpression('min(width, pi) * sin(angle) + e'));
  assert.deepEqual([...names].sort(), ['angle', 'width']);
});

test('the expression language is closed: no property access, no calls to host functions', () => {
  assert.throws(() => parseExpression('constructor.constructor("x")'), ExpressionError);
  assert.equal(errorCode('toString(1)'), 'UNKNOWN_FUNCTION');
});

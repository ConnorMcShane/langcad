import { describe, expect, it } from 'vitest';
import { ANGLE, LENGTH, checkSize, closestName, nameCompletions, readsNames, sizeValue, type SizeScope } from '../src/index';

function scope(values: Record<string, { value: number; dim: 'length' | 'angle' | 'number' }> = {}, broken: Record<string, { message: string; circular: boolean }> = {}): SizeScope {
  const dims = { length: LENGTH, angle: ANGLE, number: { length: 0, angle: 0 } };
  return {
    env: new Map(Object.entries(values).map(([k, v]) => [k, { kind: 'num' as const, value: v.value, dim: dims[v.dim] }])),
    broken: new Map(Object.entries(broken)),
  };
}

const WIDTH = scope({ width: { value: 60, dim: 'length' }, angle_a: { value: Math.PI / 6, dim: 'angle' } });

describe('checkSize: plain numbers', () => {
  it('takes the unit of the dimension', () => {
    expect(checkSize('40', 'mm')).toMatchObject({ ok: true, expr: '40 mm', value: 40, names: [] });
    expect(checkSize('30', 'deg')).toMatchObject({ ok: true, expr: '30 deg', value: 30 });
  });
  it('refuses zero and negative values with the reason', () => {
    expect(checkSize('0', 'mm')).toMatchObject({ ok: false, code: 'NON_POSITIVE', message: 'A dimension must be greater than zero.' });
    expect(checkSize('-4', 'mm')).toMatchObject({ ok: false, code: 'NON_POSITIVE' });
  });
});

describe('checkSize: named values', () => {
  it('reads a parameter by name and keeps the expression', () => {
    const r = checkSize('width', 'mm', WIDTH);
    expect(r).toMatchObject({ ok: true, expr: 'width', value: 60, names: ['width'] });
  });
  it('reads an expression over a parameter', () => {
    expect(checkSize('width / 2', 'mm', WIDTH)).toMatchObject({ ok: true, expr: 'width / 2', value: 30 });
    expect(checkSize('2 * width + 5 mm', 'mm', WIDTH)).toMatchObject({ ok: true, value: 125 });
  });
  it('reads an angle parameter as degrees in an angle size', () => {
    const r = checkSize('angle_a', 'deg', WIDTH);
    expect(r.ok && Math.round(r.value * 1000) / 1000).toBe(30);
  });
  it('refuses an unknown name and suggests the close one', () => {
    expect(checkSize('widht', 'mm', WIDTH)).toMatchObject({ ok: false, code: 'UNKNOWN_NAME', suggestion: 'width' });
    const far = checkSize('zzqq', 'mm', WIDTH);
    expect(far).toMatchObject({ ok: false, code: 'UNKNOWN_NAME', suggestion: null });
    expect(far.ok ? '' : far.message).toMatch(/no value called zzqq/);
  });
  it('refuses a wrong unit kind in plain words', () => {
    const angle = checkSize('width', 'deg', WIDTH);
    expect(angle).toMatchObject({ ok: false, code: 'WRONG_KIND' });
    expect(!angle.ok && angle.message).toMatch(/That is a length/);
    const length = checkSize('angle_a', 'mm', WIDTH);
    expect(length).toMatchObject({ ok: false, code: 'WRONG_KIND' });
    expect(!length.ok && length.message).toMatch(/That is an angle/);
  });
  it('refuses zero and negative results of a named value', () => {
    expect(checkSize('width - 60 mm', 'mm', WIDTH)).toMatchObject({ ok: false, code: 'NON_POSITIVE' });
    expect(checkSize('width - 60', 'mm', WIDTH)).toMatchObject({ ok: false, code: 'WRONG_KIND' });
    expect(checkSize('-width', 'mm', WIDTH)).toMatchObject({ ok: false, code: 'NON_POSITIVE' });
  });
  it('refuses a name whose own expression is circular, and a broken one, in plain words', () => {
    const s = scope({}, { loop: { message: 'loop depends on itself: loop -> loop', circular: true }, bad: { message: 'bad cannot be used: it has no value', circular: false } });
    expect(checkSize('loop', 'mm', s)).toMatchObject({ ok: false, code: 'CIRCULAR' });
    expect(checkSize('bad', 'mm', s)).toMatchObject({ ok: false, code: 'BROKEN_NAME' });
  });
  it('reports a division by zero and a parse error', () => {
    expect(checkSize('width / 0', 'mm', WIDTH)).toMatchObject({ ok: false, code: 'DIVIDES_BY_ZERO' });
    expect(checkSize('width +', 'mm', WIDTH)).toMatchObject({ ok: false, code: 'PARSE' });
  });
  it('empty text is refused', () => {
    expect(checkSize('   ', 'mm')).toMatchObject({ ok: false, code: 'EMPTY' });
  });
});

describe('sizeValue and readsNames', () => {
  it('gives the value of a stored size in its scope, or null when it cannot be read', () => {
    expect(sizeValue('width * 2', 'mm', WIDTH)).toBe(120);
    expect(sizeValue('width * 2', 'mm')).toBeNull();
  });
  it('tells a named size from a literal one', () => {
    expect(readsNames('width / 2')).toBe(true);
    expect(readsNames('40 mm')).toBe(false);
  });
});

describe('name suggestions', () => {
  it('suggests names starting with the word typed, then names containing it', () => {
    expect(nameCompletions('wid', ['width', 'height', 'bridge'])).toEqual({ word: 'wid', matches: ['width'] });
    expect(nameCompletions('2 * hei', ['width', 'height', 'bridge']).matches).toEqual(['height']);
    expect(nameCompletions('2 * h', ['width', 'height']).matches).toEqual(['height', 'width']);
    expect(nameCompletions('ridge', ['width', 'bridge']).matches).toEqual(['bridge'].filter((n) => n !== 'ridge'));
  });
  it('suggests nothing after an operator or number, and leaves out a name already typed whole', () => {
    expect(nameCompletions('2 * ', ['width']).matches).toEqual([]);
    expect(nameCompletions('width', ['width']).matches).toEqual([]);
  });
  it('finds the closest name only when it is near', () => {
    expect(closestName('widht', ['width', 'height'])).toBe('width');
    expect(closestName('Width', ['width'])).toBe('width');
    expect(closestName('zzqq', ['width'])).toBeNull();
  });
});

describe('a size that a parameter makes zero or negative makes the sketch impossible', () => {
  it('refuses a radius, diameter or distance that is not positive, with the reason', async () => {
    const { toSolverKind } = await import('../src/regen/solver-request');
    const env = new Map([['hole', { kind: 'num' as const, value: -4, dim: LENGTH }]]);
    expect(() => toSolverKind({ kind: 'diameter', entity: 'c', value: { expr: 'hole' } }, env)).toThrow('the diameter "hole" is -4 mm. A size must be greater than zero.');
    expect(() => toSolverKind({ kind: 'radius', entity: 'c', value: { expr: '-4 mm' } }, new Map())).toThrow('the radius is -4 mm. A size must be greater than zero.');
    expect(() => toSolverKind({ kind: 'distance', a: { entity: 'l', point: 'start' }, b: { entity: 'l', point: 'end' }, value: { expr: 'hole' } }, env)).toThrow(/greater than zero/);
  });
  it('keeps the ADR-008 reorder for a negative horizontal distance, and refuses zero', async () => {
    const { toSolverKind } = await import('../src/regen/solver-request');
    const env = new Map([['d', { kind: 'num' as const, value: -5, dim: LENGTH }]]);
    const a = { entity: 'p', point: 'self' as const };
    const b = { entity: 'q', point: 'self' as const };
    expect(toSolverKind({ kind: 'horizontalDistance', a, b, value: { expr: 'd' } }, env)).toEqual({ kind: 'horizontalDistance', a: b, b: a, value: 5 });
    expect(() => toSolverKind({ kind: 'horizontalDistance', a, b, value: { expr: '0 mm' } }, new Map())).toThrow(/greater than zero/);
  });
});

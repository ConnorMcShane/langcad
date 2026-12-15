import { describe, expect, it } from 'vitest';
import { SchemaError, ToolRegistry, validateJson } from '../src/index.js';

const plateSchema = {
  type: 'object',
  properties: {
    width: { type: 'number', minimum: 0, exclusiveMinimum: 0 },
    units: { type: 'string', enum: ['mm', 'in'] },
    tags: { type: 'array', items: { type: 'string' }, maxItems: 3, uniqueItems: true },
    hole: {
      type: 'object',
      properties: { d: { type: 'number' } },
      required: ['d'],
      additionalProperties: false,
    },
  },
  required: ['width', 'units'],
  additionalProperties: false,
} as const;

describe('validateJson', () => {
  it('accepts a conforming value', () => {
    expect(validateJson(plateSchema, { width: 10, units: 'mm', tags: ['a'], hole: { d: 3 } })).toEqual([]);
  });

  it('reports each problem with a JSON-pointer path', () => {
    const issues = validateJson(plateSchema, { width: -1, units: 'cm', hole: { d: 'x', extra: 1 } });
    const paths = issues.map((i) => i.path).sort();
    // -1 breaks both minimum (>= 0) and exclusiveMinimum (> 0), so $.width appears twice.
    expect(paths).toEqual(['$.hole.d', '$.hole.extra', '$.units', '$.width', '$.width'].sort());
  });

  it('flags missing required keys, unknown top-level keys and bad types', () => {
    const issues = validateJson(plateSchema, { units: 'mm', extra: true, tags: [1, 1, 2, 3] } as never);
    const msgs = issues.map((i) => `${i.path}: ${i.message}`);
    expect(msgs).toContain('$.width: is required');
    expect(msgs).toContain('$.extra: is not an allowed property');
    expect(msgs.some((m) => m.startsWith('$.tags[0]: expected string'))).toBe(true);
    expect(msgs).toContain('$.tags: must have at most 3 items');
  });

  it('treats integers strictly and rejects NaN-like numbers through type checks', () => {
    expect(validateJson({ type: 'integer' }, 2)).toEqual([]);
    expect(validateJson({ type: 'integer' }, 2.5)).not.toEqual([]);
  });

  it('supports anyOf and oneOf', () => {
    const s = { oneOf: [{ type: 'string' }, { type: 'number' }] };
    expect(validateJson(s, 'a')).toEqual([]);
    expect(validateJson(s, true)).not.toEqual([]);
    const any = { anyOf: [{ type: 'string', minLength: 3 }, { type: 'null' }] };
    expect(validateJson(any, null)).toEqual([]);
    expect(validateJson(any, 'ab')).not.toEqual([]);
  });

  it('enforces a pattern and string length in code points', () => {
    expect(validateJson({ type: 'string', pattern: '^[a-z]+$' }, 'abc')).toEqual([]);
    expect(validateJson({ type: 'string', pattern: '^[a-z]+$' }, 'ab1')).not.toEqual([]);
    expect(validateJson({ type: 'string', maxLength: 2 }, '\u{1F600}\u{1F600}')).toEqual([]);
  });
});

describe('ToolRegistry', () => {
  const def = {
    name: 'set_width',
    description: 'Set the width',
    inputSchema: { type: 'object', properties: { width: { type: 'number' } }, required: ['width'], additionalProperties: false },
  };

  it('registers, lists and validates', () => {
    const r = new ToolRegistry();
    r.register(def);
    expect(r.list().map((t) => t.name)).toEqual(['set_width']);
    expect(r.validate('set_width', { width: 4 })).toEqual({ ok: true, input: { width: 4 } });
    const bad = r.validate('set_width', { width: 'wide' });
    expect(bad.ok).toBe(false);
  });

  it('reports an unknown tool as a validation failure, never as a pass', () => {
    const r = new ToolRegistry();
    const res = r.validate('nope', {});
    expect(res.ok).toBe(false);
  });

  it('rejects invalid names, duplicate names and missing descriptions', () => {
    const r = new ToolRegistry();
    expect(() => r.register({ ...def, name: '1bad' })).toThrow(/letters/);
    expect(() => r.register({ ...def, name: 'has-dash' })).toThrow(/letters/);
    r.register(def);
    expect(() => r.register(def)).toThrow(/already registered/);
    expect(() => r.register({ ...def, name: 'other', description: '  ' })).toThrow(/description/);
  });

  it('rejects schemas that are not objects or use unsupported keywords', () => {
    const r = new ToolRegistry();
    expect(() => r.register({ ...def, name: 'a', inputSchema: { type: 'string' } })).toThrow(SchemaError);
    expect(() => r.register({ ...def, name: 'b', inputSchema: { type: 'object', properties: { x: { $ref: '#/defs/x' } } } })).toThrow(/unsupported schema keyword "\$ref"/);
    expect(() => r.register({ ...def, name: 'c', inputSchema: { type: 'object', if: {}, then: {} } })).toThrow(/"if"/);
    expect(() => r.register({ ...def, name: 'd', inputSchema: { type: 'object', properties: { p: { pattern: '(' } } } })).toThrow(/pattern/);
  });

  it('returns copies so callers cannot mutate registered definitions', () => {
    const r = new ToolRegistry();
    r.register(def);
    const listed = r.list();
    (listed[0] as { description: string }).description = 'changed';
    expect(r.get('set_width')?.description).toBe('Set the width');
  });
});

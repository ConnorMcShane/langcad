// A small JSON Schema validator for tool arguments.
//
// Supported keywords: type, enum, const, properties, required, additionalProperties (boolean or schema),
// items, minItems, maxItems, uniqueItems, minimum, maximum, exclusiveMinimum, exclusiveMaximum,
// minLength, maxLength, pattern, anyOf, oneOf, plus annotations (title, description, default, examples,
// $schema, format). Anything else, including $ref, is rejected when the schema is registered, so a tool
// can never silently accept arguments that the validator does not check.

import type { JsonSchema, JsonValue } from './types.js';

export class SchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SchemaError';
  }
}

export interface ValidationIssue {
  path: string; // JSON pointer style, '$' for the root
  message: string;
}

const ANNOTATIONS = new Set(['title', 'description', 'default', 'examples', '$schema', 'format']);
const KEYWORDS = new Set([
  'type', 'enum', 'const', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems',
  'uniqueItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength',
  'pattern', 'anyOf', 'oneOf',
]);
const TYPES = new Set(['null', 'boolean', 'integer', 'number', 'string', 'array', 'object']);

// Throws SchemaError if the schema uses a keyword this validator does not implement.
export function assertSupportedSchema(schema: unknown, path = '$'): void {
  if (schema === true || schema === false) return;
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    throw new SchemaError(`${path}: schema must be an object`);
  }
  const s = schema as Record<string, unknown>;
  for (const key of Object.keys(s)) {
    if (!KEYWORDS.has(key) && !ANNOTATIONS.has(key)) {
      throw new SchemaError(`${path}: unsupported schema keyword "${key}"`);
    }
  }
  if ('type' in s) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    for (const t of types) {
      if (typeof t !== 'string' || !TYPES.has(t)) throw new SchemaError(`${path}: unknown type ${JSON.stringify(t)}`);
    }
  }
  if ('pattern' in s) {
    if (typeof s.pattern !== 'string') throw new SchemaError(`${path}: pattern must be a string`);
    try {
      new RegExp(s.pattern, 'u');
    } catch {
      throw new SchemaError(`${path}: pattern is not a valid regular expression`);
    }
  }
  if ('enum' in s && !Array.isArray(s.enum)) throw new SchemaError(`${path}: enum must be an array`);
  if ('required' in s && !(Array.isArray(s.required) && s.required.every((r) => typeof r === 'string'))) {
    throw new SchemaError(`${path}: required must be an array of strings`);
  }
  if (s.properties !== undefined) {
    if (typeof s.properties !== 'object' || s.properties === null) throw new SchemaError(`${path}: properties must be an object`);
    for (const [k, v] of Object.entries(s.properties as Record<string, unknown>)) assertSupportedSchema(v, `${path}.properties.${k}`);
  }
  if (s.additionalProperties !== undefined && typeof s.additionalProperties !== 'boolean') {
    assertSupportedSchema(s.additionalProperties, `${path}.additionalProperties`);
  }
  if (s.items !== undefined) assertSupportedSchema(s.items, `${path}.items`);
  for (const k of ['anyOf', 'oneOf'] as const) {
    if (s[k] !== undefined) {
      if (!Array.isArray(s[k])) throw new SchemaError(`${path}: ${k} must be an array`);
      (s[k] as unknown[]).forEach((sub, i) => assertSupportedSchema(sub, `${path}.${k}[${i}]`));
    }
  }
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v; // 'string' | 'number' | 'boolean' | 'object'
}

function matchesType(v: unknown, t: string): boolean {
  switch (t) {
    case 'integer':
      return typeof v === 'number' && Number.isInteger(v);
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'object':
      return typeof v === 'object' && v !== null && !Array.isArray(v);
    default:
      return typeOf(v) === t;
  }
}

function deepEqual(a: JsonValue, b: JsonValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Validates a parsed JSON value against a schema from assertSupportedSchema. Returns every issue found.
export function validateJson(schema: JsonSchema | boolean, value: JsonValue, path = '$'): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  walk(schema as unknown, value, path, issues);
  return issues;
}

function walk(schema: unknown, v: JsonValue, path: string, out: ValidationIssue[]): void {
  if (schema === true) return;
  if (schema === false) {
    out.push({ path, message: 'no value is allowed here' });
    return;
  }
  const s = schema as Record<string, unknown>;

  if ('type' in s) {
    const types = Array.isArray(s.type) ? (s.type as string[]) : [s.type as string];
    if (!types.some((t) => matchesType(v, t))) {
      out.push({ path, message: `expected ${types.join(' or ')}, got ${typeOf(v)}` });
      return; // further checks would only add noise
    }
  }
  if ('const' in s && !deepEqual(s.const as JsonValue, v)) out.push({ path, message: 'value does not match const' });
  if (Array.isArray(s.enum) && !(s.enum as JsonValue[]).some((e) => deepEqual(e, v))) {
    out.push({ path, message: `must be one of ${JSON.stringify(s.enum)}` });
  }

  if (typeof v === 'number') {
    if (typeof s.minimum === 'number' && v < s.minimum) out.push({ path, message: `must be >= ${s.minimum}` });
    if (typeof s.maximum === 'number' && v > s.maximum) out.push({ path, message: `must be <= ${s.maximum}` });
    if (typeof s.exclusiveMinimum === 'number' && v <= s.exclusiveMinimum) out.push({ path, message: `must be > ${s.exclusiveMinimum}` });
    if (typeof s.exclusiveMaximum === 'number' && v >= s.exclusiveMaximum) out.push({ path, message: `must be < ${s.exclusiveMaximum}` });
  }

  if (typeof v === 'string') {
    const len = [...v].length; // code points, as JSON Schema counts them
    if (typeof s.minLength === 'number' && len < s.minLength) out.push({ path, message: `must be at least ${s.minLength} characters` });
    if (typeof s.maxLength === 'number' && len > s.maxLength) out.push({ path, message: `must be at most ${s.maxLength} characters` });
    if (typeof s.pattern === 'string' && !new RegExp(s.pattern, 'u').test(v)) out.push({ path, message: 'does not match pattern' });
  }

  if (Array.isArray(v)) {
    if (typeof s.minItems === 'number' && v.length < s.minItems) out.push({ path, message: `must have at least ${s.minItems} items` });
    if (typeof s.maxItems === 'number' && v.length > s.maxItems) out.push({ path, message: `must have at most ${s.maxItems} items` });
    if (s.uniqueItems === true) {
      const seen = new Set(v.map((x) => JSON.stringify(x)));
      if (seen.size !== v.length) out.push({ path, message: 'items must be unique' });
    }
    if (s.items !== undefined) v.forEach((item, i) => walk(s.items, item, `${path}[${i}]`, out));
  }

  if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
    const props = (s.properties ?? {}) as Record<string, unknown>;
    for (const r of (s.required as string[] | undefined) ?? []) {
      if (!Object.hasOwn(v, r)) out.push({ path: `${path}.${r}`, message: 'is required' });
    }
    for (const [k, val] of Object.entries(v)) {
      if (Object.hasOwn(props, k)) walk(props[k], val, `${path}.${k}`, out);
      else if (s.additionalProperties === false) out.push({ path: `${path}.${k}`, message: 'is not an allowed property' });
      else if (s.additionalProperties !== undefined && s.additionalProperties !== true) {
        walk(s.additionalProperties, val, `${path}.${k}`, out);
      }
    }
  }

  if (Array.isArray(s.anyOf)) {
    const ok = (s.anyOf as unknown[]).some((sub) => validateJson(sub as JsonSchema, v).length === 0);
    if (!ok) out.push({ path, message: 'matches none of the allowed forms' });
  }
  if (Array.isArray(s.oneOf)) {
    const n = (s.oneOf as unknown[]).filter((sub) => validateJson(sub as JsonSchema, v).length === 0).length;
    if (n !== 1) out.push({ path, message: `must match exactly one allowed form (matched ${n})` });
  }
}

// Deep copy of a parsed JSON value. Keys are defined as own data properties, so a key such as "__proto__"
// stays an ordinary key and never changes a prototype. Validated arguments are returned as this copy.
export function cloneJson(v: JsonValue): JsonValue {
  if (Array.isArray(v)) return v.map((x) => cloneJson(x));
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, JsonValue> = {};
    for (const k of Object.keys(v)) {
      Object.defineProperty(out, k, {
        value: cloneJson((v as Record<string, JsonValue>)[k] as JsonValue),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return v;
}

// Generic tool registry. It holds definitions and validates arguments. It holds no CAD tools:
// those are defined by a later mission and passed in as ordinary ToolDef values plus an executor.

import { assertSupportedSchema, cloneJson, SchemaError, validateJson, type ValidationIssue } from './schema.js';
import type { JsonSchema, JsonValue, ToolDef } from './types.js';

const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export type ValidationResult = { ok: true; input: JsonValue } | { ok: false; issues: ValidationIssue[] };

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDef>();

  // Throws SchemaError or Error on an invalid definition. Definitions are checked once, here.
  register(def: ToolDef): void {
    if (!NAME_PATTERN.test(def.name)) {
      throw new Error(`tool name "${def.name}" must be 1-64 letters, digits or underscores, starting with a letter`);
    }
    if (this.tools.has(def.name)) throw new Error(`tool "${def.name}" is already registered`);
    if (typeof def.description !== 'string' || def.description.trim() === '') {
      throw new Error(`tool "${def.name}" needs a description`);
    }
    const schema = def.inputSchema as JsonSchema;
    if (typeof schema !== 'object' || schema === null || schema.type !== 'object') {
      throw new SchemaError(`tool "${def.name}": inputSchema must have "type": "object"`);
    }
    assertSupportedSchema(schema, `${def.name}.inputSchema`);
    this.tools.set(def.name, { ...def });
  }

  get(name: string): ToolDef | undefined {
    return this.tools.get(name);
  }

  list(): ToolDef[] {
    return [...this.tools.values()].map((t) => ({ ...t }));
  }

  // Validates parsed arguments against the tool's schema. Never executes anything.
  validate(name: string, input: JsonValue): ValidationResult {
    const def = this.tools.get(name);
    if (!def) return { ok: false, issues: [{ path: '$', message: `unknown tool "${name}"` }] };
    const issues = validateJson(def.inputSchema, input);
    return issues.length === 0 ? { ok: true, input: cloneJson(input) } : { ok: false, issues };
  }
}

// Human-readable text for a validation failure, returned to the model as a tool error.
export function formatIssues(issues: ValidationIssue[]): string {
  return issues
    .slice(0, 20)
    .map((i) => `${i.path}: ${i.message}`)
    .join('\n');
}

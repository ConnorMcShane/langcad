// DEPRECATED (2026-12-21): shape-specific assistant tool. It stays working until the intermediate representation
// language covers this operation (docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md, Phase 3). Do not add new tools of
// this kind, and do not extend this one. Remove it once the IR path has equivalent coverage and tests.
import { setParameterExpr, type ModelDocument } from '@cad/document';
import type { CadToolBridge } from './tool-bridge';

/** The first write tool: it proposes an expression change, which the bridge previews and never commits automatically. */
export function registerSetParameter(bridge: CadToolBridge): void {
  bridge.register({
    definition: {
      name: 'set_parameter',
      description: 'Propose changing the expression of an existing named CAD parameter. The app previews the result and waits for the user to confirm before applying it.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 64 },
          expression: { type: 'string', minLength: 1, maxLength: 128 },
        },
        required: ['name', 'expression'],
        additionalProperties: false,
      },
      strict: true,
    },
    prepare: (input, document) => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected a parameter name and expression.');
      const name = input.name;
      const expression = input.expression;
      if (typeof name !== 'string' || typeof expression !== 'string') throw new Error('Expected a parameter name and expression.');
      const parameter = document.parameters.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
      if (!parameter) throw new Error(`There is no parameter named "${name}". Inspect the model and use an existing parameter name.`);
      return {
        label: `Set ${parameter.name}`,
        summary: `${parameter.name}: ${parameter.expr} → ${expression}`,
        change: (doc: ModelDocument) => setParameterExpr(doc, parameter.id, expression.trim()),
      };
    },
  });
}

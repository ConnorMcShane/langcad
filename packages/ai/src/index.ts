// Public surface of @cad/ai. Import from here only.
export * from './types.js';
export { ArgAccumulator, StreamAccumulator, collect, checkCapabilities, type AccumulatedMessage } from './core.js';
export { ToolRegistry, formatIssues, type ValidationResult } from './tools.js';
export { assertSupportedSchema, validateJson, SchemaError, type ValidationIssue } from './schema.js';
export {
  runAgent,
  type AgentEvent,
  type AgentOptions,
  type AgentResult,
  type AgentStatus,
  type ToolCallRequest,
  type ToolExecutor,
  type ToolOutcome,
} from './agent.js';
export { FakeProvider, FULL_CAPABILITIES, textTurn, toolTurn, type FakeEnd, type FakeTurn } from './fake.js';

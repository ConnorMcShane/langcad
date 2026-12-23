// Lets an outside assistant that the user runs, such as Claude Code, work on the part that is open in the app (ADR-021). The
// outside assistant speaks the Model Context Protocol to /mcp. This file only carries its calls to the open app and the answers
// back: the app builds the part, and puts it in the model as a step the user can undo. No model provider is involved here, and no
// account or key is read.
//
// Protocol: https://modelcontextprotocol.io/specification (streamable HTTP, answers as plain JSON).

import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { formatSse } from './sse.js';

export interface ConnectorTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
}

/** What an outside assistant is told and may call. Loaded on its first call, so the backend starts as fast as before. */
export interface ConnectorGuide {
  readonly tools: readonly ConnectorTool[];
  /** The whole design guide, with the CAD language. */
  readonly guide: string;
}

export interface McpAnswer {
  readonly status: number;
  readonly body?: unknown;
}

export interface Connector {
  mcp(call: unknown): Promise<McpAnswer>;
  /** The open app listens here for calls. A newer window takes over from an older one. */
  attach(res: ServerResponse): void;
  /** The app's answer to one call. False when nobody waits for it. */
  answer(value: unknown): boolean;
  close(): void;
}

const GUIDE_TOOL: ConnectorTool = {
  name: 'design_guide',
  description: 'How to design parts here, and the CAD language with examples. Read it once, before the first write_model or edit_model.',
  inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
};

const INSTRUCTIONS =
  'These tools work on the CAD part that is open in the app on this computer. Call design_guide first: parts are written in a small CAD language that it explains. Use write_model for a new part, and read_model then edit_model to change one. Every version that builds without errors appears in the app at once, as a step the user can undo.';

const NOT_OPEN =
  'The CAD app is not listening. Ask the user to open the app in the browser and to turn on "Claude Code" in its Assistant panel, then try again.';

const PING_MS = 20_000;

function text(t: string, isError = false): { content: unknown[]; isError?: true } {
  return { content: [{ type: 'text', text: t }], ...(isError ? { isError: true as const } : {}) };
}

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function createConnector(options: { readonly load: () => Promise<ConnectorGuide>; readonly timeoutMs?: number }): Connector {
  const timeoutMs = options.timeoutMs ?? 180_000;
  let app: ServerResponse | null = null;
  let client = '';
  let loaded: Promise<ConnectorGuide> | null = null;
  const waiting = new Map<string, (answer: { content: unknown[]; isError?: true }) => void>();

  const guide = () => {
    loaded ??= options.load().catch((e: unknown) => {
      loaded = null; // The next call tries again.
      throw e;
    });
    return loaded;
  };

  function failAll(reason: string): void {
    for (const done of [...waiting.values()]) done(text(reason, true));
  }

  function callApp(name: string, input: unknown): Promise<unknown> {
    const target = app;
    if (!target) return Promise.resolve(text(NOT_OPEN, true));
    return new Promise((resolve) => {
      const id = randomUUID();
      const done = (answer: { content: unknown[]; isError?: true }) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(answer);
      };
      const timer = setTimeout(() => done(text('The app did not answer in time. Read the model before you go on.', true)), timeoutMs);
      waiting.set(id, done);
      target.write(formatSse('call', { id, name, input }));
    });
  }

  async function result(method: string, params: Record<string, unknown>): Promise<unknown | undefined> {
    switch (method) {
      case 'initialize': {
        client = String(record(params.clientInfo)?.name ?? '').slice(0, 60);
        app?.write(formatSse('client', { name: client }));
        return { protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'cad', version: '1' }, instructions: INSTRUCTIONS };
      }
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: [GUIDE_TOOL, ...(await guide()).tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))] };
      case 'tools/call': {
        const name = String(params.name ?? '');
        if (name === GUIDE_TOOL.name) return text((await guide()).guide);
        if (!(await guide()).tools.some((t) => t.name === name)) return text(`There is no tool '${name}'.`, true);
        return callApp(name, params.arguments ?? {});
      }
      default:
        return undefined;
    }
  }

  return {
    async mcp(value) {
      const call = record(value);
      if (!call || call.jsonrpc !== '2.0' || typeof call.method !== 'string') return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'not a JSON-RPC call' } } };
      if (call.id === undefined || call.id === null) return { status: 202 }; // a notification needs no answer
      const r = await result(call.method, record(call.params) ?? {});
      if (r === undefined) return { status: 200, body: { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: `no method ${call.method}` } } };
      return { status: 200, body: { jsonrpc: '2.0', id: call.id, result: r } };
    },
    attach(res) {
      if (app) {
        app.write(formatSse('replaced', {}));
        app.end();
        failAll('The app was opened in another window. Read the model before you go on.');
      }
      app = res;
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      res.write(formatSse('ready', { client }));
      const ping = setInterval(() => res.write(': keep\n\n'), PING_MS);
      ping.unref();
      res.on('close', () => {
        clearInterval(ping);
        if (app !== res) return;
        app = null;
        failAll(NOT_OPEN);
      });
    },
    answer(value) {
      const v = record(value);
      const done = typeof v?.id === 'string' ? waiting.get(v.id) : undefined;
      if (!done || !Array.isArray(v?.content)) return false;
      done({ content: v.content, ...(v.isError === true ? { isError: true as const } : {}) });
      return true;
    },
    close() {
      app?.end();
      app = null;
      failAll(NOT_OPEN);
    },
  };
}

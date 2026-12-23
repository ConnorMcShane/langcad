// The relay between an outside assistant and the open app: who may use it, what it says when the app is not there, and that a call
// reaches the app and its answer comes back.
import { createServer, request, type Server } from 'node:http';
import { createServer as netServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeProvider, textTurn } from '@cad/ai';
import { createApp } from '../src/app.js';
import { createConnector } from '../src/connector.js';
import { LlamaManager } from '../src/llama/manager.js';
import { createLogger } from '../src/logger.js';
import { fakeKeys, testConfig } from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const JSON_TYPE = { 'content-type': 'application/json' };
let servers: Server[] = [];

afterEach(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  servers = [];
});

async function start(options: { timeoutMs?: number; load?: () => Promise<never> } = {}): Promise<number> {
  const port = await new Promise<number>((ok) => {
    const s = netServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => ok(p));
    });
  });
  const config = testConfig({ server: { port }, llama: { binary: '/no/such/llama' } });
  const connector = createConnector({
    load: options.load ?? (async () => ({ tools: [{ name: 'read_model', description: 'reads', inputSchema: { type: 'object' } }], guide: 'THE GUIDE' })),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
  const app = createApp({
    config, connector, keys: fakeKeys({}), providers: { anthropic: new FakeProvider([textTurn('x')]) },
    llama: new LlamaManager({ config: config.llama, pidFile: '/no/such/pid' }), logger: createLogger(() => undefined, () => []),
  });
  const server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((ok) => server.listen(port, '127.0.0.1', ok));
  servers.push(server);
  return port;
}

interface Reply { status: number; body: any }

function send(port: number, method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<Reply> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += String(c)));
      res.on('end', () => ok({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : undefined }));
    });
    req.on('error', fail);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const mcp = (port: number, method: string, params: unknown = {}, headers: Record<string, string> = {}) =>
  send(port, 'POST', '/mcp', { ...JSON_TYPE, ...headers }, { jsonrpc: '2.0', id: 1, method, params });

/** Stands in for the open app: listens, and hands each event to `on`. */
async function openApp(port: number, on: (event: string, data: any) => void): Promise<{ close(): void }> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/connector/stream', headers: { origin: ORIGIN } }, (res) => {
      let buffer = '';
      res.on('data', (c) => {
        buffer += String(c);
        for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
          const frame = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const event = /^event: (.*)$/m.exec(frame)?.[1];
          const data = /^data: (.*)$/m.exec(frame)?.[1];
          if (!event) continue;
          if (event === 'ready') ok({ close: () => req.destroy() });
          on(event, JSON.parse(data ?? '{}'));
        }
      });
      res.on('error', () => undefined);
    });
    req.on('error', fail);
    req.end();
  });
}

const answer = (port: number, body: unknown) => send(port, 'POST', '/api/connector/answer', { ...JSON_TYPE, origin: ORIGIN }, body);

describe('who may use the connection', () => {
  it('refuses /mcp from any web page, the app included', async () => {
    const port = await start();
    expect((await mcp(port, 'ping', {}, { origin: 'https://example.com' })).status).toBe(403);
    expect((await mcp(port, 'ping', {}, { origin: ORIGIN })).status).toBe(403);
    expect((await mcp(port, 'ping')).body.result).toEqual({});
  });
  it('lets only the app listen for calls and answer them', async () => {
    const port = await start();
    expect((await send(port, 'GET', '/api/connector/stream', {})).status).toBe(403);
    expect((await send(port, 'POST', '/api/connector/answer', JSON_TYPE, { id: 'x', content: [] })).status).toBe(403);
    expect((await answer(port, { id: 'nobody-asked', content: [] })).status).toBe(404);
  });
});

describe('the protocol', () => {
  it('introduces itself, takes notifications, and refuses methods it does not have', async () => {
    const port = await start();
    const hello = await mcp(port, 'initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'claude-code' } });
    expect(hello.body.result).toMatchObject({ protocolVersion: '2025-03-26', serverInfo: { name: 'cad' } });
    expect(hello.body.result.instructions).toContain('design_guide');
    expect((await send(port, 'POST', '/mcp', JSON_TYPE, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    expect((await mcp(port, 'resources/list')).body.error.code).toBe(-32601);
    expect((await send(port, 'GET', '/mcp', {})).status).toBe(405);
    expect((await send(port, 'POST', '/mcp', JSON_TYPE, { hello: 1 })).status).toBe(400);
  });
  it('lists the tools and gives the guide with no app open', async () => {
    const port = await start();
    expect((await mcp(port, 'tools/list')).body.result.tools.map((t: { name: string }) => t.name)).toEqual(['design_guide', 'read_model']);
    expect((await mcp(port, 'tools/call', { name: 'design_guide' })).body.result.content[0].text).toBe('THE GUIDE');
  });
});

describe('calls to the app', () => {
  it('says how to connect when the app is not listening', async () => {
    const r = (await mcp(await start(), 'tools/call', { name: 'read_model' })).body.result;
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('turn on "Claude Code"');
  });
  it('carries a call to the app and its answer back', async () => {
    const port = await start();
    const app = await openApp(port, (event, data) => {
      if (event === 'call') void answer(port, { id: data.id, content: [{ type: 'text', text: `${data.name} ${data.input.views}` }] });
    });
    const r = await mcp(port, 'tools/call', { name: 'read_model', arguments: { views: 'top' } });
    expect(r.body.result).toEqual({ content: [{ type: 'text', text: 'read_model top' }] });
    app.close();
  });
  it('never passes a tool to the app that is not on the list', async () => {
    const port = await start();
    const seen: string[] = [];
    await openApp(port, (event) => seen.push(event));
    expect((await mcp(port, 'tools/call', { name: 'delete_everything' })).body.result.isError).toBe(true);
    expect(seen).toEqual(['ready']);
  });
  it('ends a waiting call when the app closes, or takes too long', async () => {
    const port = await start({ timeoutMs: 150 });
    const app = await openApp(port, (event) => {
      if (event === 'call') app.close();
    });
    expect((await mcp(port, 'tools/call', { name: 'read_model' })).body.result.content[0].text).toContain('not listening');
    await openApp(port, () => undefined);
    expect((await mcp(port, 'tools/call', { name: 'read_model' })).body.result.content[0].text).toContain('did not answer in time');
  });
  it('gives the calls to the newest window and tells the older one', async () => {
    const port = await start();
    const first: string[] = [];
    await openApp(port, (event) => first.push(event));
    await openApp(port, (event, data) => {
      if (event === 'call') void answer(port, { id: data.id, content: [{ type: 'text', text: 'second' }] });
    });
    expect((await mcp(port, 'tools/call', { name: 'read_model' })).body.result.content[0].text).toBe('second');
    expect(first).toEqual(['ready', 'replaced']);
  });
});

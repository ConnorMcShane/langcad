// Claude Code on the open part (ADR-021). The relay is the real one from the backend, and the part is built by the real kernel. Only
// Claude Code itself is played by this test: it sends the same calls over the same protocol.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { createConnector } from '../../server/src/connector';

/** Where the published app looks for the backend. */
const BACKEND = 'http://127.0.0.1:5174';
const PROGRAM = 'model("Plate")\nparam t = 5 mm\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (40, 20))\n}\nplate = extrude(s, distance: t)\n';
const TOOLS = ['read_model', 'write_model', 'edit_model'].map((name) => ({ name, description: name, inputSchema: { type: 'object' } }));

let server: Server;
let url = '';
const connector = createConnector({ load: async () => ({ tools: TOOLS, guide: 'guide' }) });

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
    }
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    if (req.url === '/api/connector/stream') return connector.attach(res);
    let body = '';
    for await (const chunk of req) body += String(chunk);
    if (req.url === '/api/connector/answer') return void res.writeHead(connector.answer(JSON.parse(body)) ? 204 : 404).end();
    if (req.url === '/mcp') {
      const a = await connector.mcp(JSON.parse(body));
      return void res.writeHead(a.status, { 'content-type': 'application/json' }).end(a.body === undefined ? undefined : JSON.stringify(a.body));
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(() => {
  connector.close();
  server.closeAllConnections();
  server.close();
});

async function claude(method: string, params: unknown): Promise<any> {
  const r = await fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return ((await r.json()) as { result: unknown }).result;
}
const tool = (name: string, args: unknown) => claude('tools/call', { name, arguments: args });
const said = (r: any): string => r.content.map((c: { text?: string }) => c.text ?? '').join('\n');

async function openApp(page: Page): Promise<void> {
  await page.addInitScript((u) => {
    (window as unknown as { __CAD_ASSISTANT_BACKEND__: string }).__CAD_ASSISTANT_BACKEND__ = u;
  }, url);
  // The published build takes no other address: what it asks of the backend on this computer is sent to the one of this test.
  await page.route((asked) => asked.origin === BACKEND, (route) => route.continue({ url: url + new URL(route.request().url()).pathname }));
  await page.goto('/');
  await page.getByTestId('tab-assistant').click();
}

test('Claude Code makes and changes the open part; each change is one undo step', async ({ page }) => {
  await openApp(page);
  // Off until the user turns it on.
  await expect(page.getByTestId('connector-status')).toHaveText('Off');
  expect(said(await tool('read_model', {}))).toContain('not listening');

  await page.getByTestId('connector').locator('summary').click();
  await expect(page.getByTestId('connector-command')).toContainText(`claude mcp add`);
  await page.getByTestId('connector-toggle').check();
  await expect(page.getByTestId('connector-status')).toHaveText('Waiting');
  await claude('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } });
  await expect(page.getByTestId('connector-status')).toHaveText('Connected');

  const made = await tool('write_model', { program: PROGRAM });
  expect(said(made)).toContain('now in the app');
  await expect(page.getByTestId('param-expr-t')).toHaveValue('5 mm');
  const changed = await tool('edit_model', { edits: [{ find: 't = 5 mm', replace: 't = 8 mm' }] });
  expect(said(changed)).toContain('now in the app');
  await expect(page.getByTestId('param-expr-t')).toHaveValue('8 mm');
  await expect(page.getByTestId('connector-note')).toContainText('Undo takes it back');

  // A version with errors is answered with the reason, and the part on the screen stays.
  const bad = await tool('edit_model', { edits: [{ find: 'distance: t', replace: 'distance: nothing' }] });
  expect(said(bad)).toContain('NOT BUILT');
  await expect(page.getByTestId('param-expr-t')).toHaveValue('8 mm');

  await page.getByTestId('undo-button').click();
  await expect(page.getByTestId('param-expr-t')).toHaveValue('5 mm');

  // After work by hand, an edit for the older model is not made.
  const stale = await tool('edit_model', { edits: [{ find: 't = 8 mm', replace: 't = 9 mm' }] });
  expect(said(stale)).toContain('The user changed the model');
  await expect(page.getByTestId('param-expr-t')).toHaveValue('5 mm');
});

test('the connection comes back after a reload, and stops when it is turned off', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('connector').locator('summary').click();
  await page.getByTestId('connector-toggle').check();
  await expect(page.getByTestId('connector-status')).not.toHaveText('No backend');
  await page.reload();
  await page.getByTestId('tab-assistant').click();
  await expect.poll(async () => said(await tool('read_model', {}))).not.toContain('not listening');
  await page.getByTestId('connector').locator('summary').click();
  await page.getByTestId('connector-toggle').uncheck();
  await expect(page.getByTestId('connector-status')).toHaveText('Off');
  await expect.poll(async () => said(await tool('read_model', {}))).toContain('not listening');
});

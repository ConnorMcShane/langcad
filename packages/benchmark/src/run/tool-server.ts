// Gives the tools of the CAD workbench to a program that speaks the Model Context Protocol, such as Claude Code. It runs inside the
// benchmark on this computer only, under an address that is new for every run. It offers these tools and nothing else.
// Protocol: https://modelcontextprotocol.io/specification (streamable HTTP, answers as plain JSON).

import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { JsonValue } from '@cad/ai';
import { CadWorkbench, SPARE_ROUNDS } from '@cad/engine';

interface Call {
  readonly jsonrpc: '2.0';
  readonly id?: number | string;
  readonly method: string;
  readonly params?: { readonly name?: string; readonly arguments?: JsonValue; readonly protocolVersion?: string };
}

export class ToolServer {
  private server: Server | null = null;
  private readonly path = `/${randomBytes(24).toString('hex')}`;
  private bench: CadWorkbench | null = null;
  private images = true;
  private spare = SPARE_ROUNDS;
  private queue: Promise<unknown> = Promise.resolve();
  private over: (() => void) | null = null;

  async open(): Promise<string> {
    this.server = createServer((req, res) => {
      void (async () => {
        if (req.url !== this.path) return res.writeHead(404).end();
        // There is no stream from the server's side, and no session to end.
        if (req.method !== 'POST') return res.writeHead(405, { allow: 'POST' }).end();
        const call = JSON.parse(await body(req)) as Call;
        if (call.id === undefined) return res.writeHead(202).end();
        const answer = await this.answer(call);
        return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...answer }));
      })().catch((e: unknown) => res.writeHead(500).end(String(e)));
    });
    await new Promise<void>((ok) => this.server!.listen(0, '127.0.0.1', ok));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}${this.path}`;
  }

  /** The tools work on this workbench from now on. `over` is called when a stopped task has used its last calls. */
  use(bench: CadWorkbench | null, images: boolean, over: () => void): void {
    this.bench = bench;
    this.images = images;
    this.spare = SPARE_ROUNDS;
    this.over = over;
  }

  async close(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((ok) => (this.server ? this.server.close(() => ok()) : ok()));
  }

  private async answer(call: Call): Promise<{ result: unknown } | { error: { code: number; message: string } }> {
    switch (call.method) {
      case 'initialize':
        return { result: { protocolVersion: call.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'cad', version: '1' } } };
      case 'ping':
        return { result: {} };
      case 'tools/list':
        return { result: { tools: CadWorkbench.tools({ recipes: false }).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } };
      case 'tools/call': {
        // One at a time: every build changes the same draft.
        const work = this.queue.then(async () => {
          const bench = this.bench;
          if (!bench) return { content: [{ type: 'text', text: 'This task is over.' }], isError: true };
          if (bench.stopped !== null && this.spare-- <= 0) {
            this.over?.();
            return { content: [{ type: 'text', text: 'This task is over.' }], isError: true };
          }
          const a = await bench.run(call.params?.name ?? '', call.params?.arguments ?? {}, this.images);
          // A program with errors is a normal answer, as in the app. The text says what is wrong.
          return { content: a.content.map((p) => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image', data: p.source.data, mimeType: p.source.mediaType })) };
        });
        this.queue = work.catch(() => undefined);
        return { result: await work };
      }
      default:
        return { error: { code: -32601, message: `no method ${call.method}` } };
    }
  }
}

async function body(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const p of req) parts.push(p as Buffer);
  return Buffer.concat(parts).toString('utf8');
}

// Manual smoke test against the real Gemma 4 E4B model. NOT part of `npm run check`.
// It loads the model once, runs four checks, records tokens per second and peak memory, and stops the model.
//   1. a streamed reply
//   2. a tool call, validated, executed by the agent loop, and its result returned to the model
//   3. a cancel: the stream must end as cancelled and the server must stop generating
//   4. a description of a small generated PNG (two colour halves)
// Run: npm run smoke:gemma --workspace @cad/server   (from the repository root)

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, runAgent, ToolRegistry, type AgentEvent, type LLMStreamEvent, type Message, type ToolExecutor } from '@cad/ai';
import { createLlamaProvider } from '../src/adapters/llamacpp.js';
import { loadConfig, DEFAULT_CONFIG_PATH } from '../src/config.js';
import { LlamaManager } from '../src/llama/manager.js';

const MODEL_ID = 'gemma-4-e4b';
const pidFile = join(dirname(fileURLToPath(import.meta.url)), '..', '.run', 'smoke-gemma.pid');

function log(section: string, msg: string): void {
  process.stdout.write(`[${section}] ${msg}\n`);
}

// ---- memory sampling of the llama-server child (RSS, in MiB) ------------------------------------

function rssMiB(pid: number): Promise<number> {
  return new Promise((resolveP) => {
    execFile('/bin/ps', ['-o', 'rss=', '-p', String(pid)], (err, stdout) => {
      const kb = err ? 0 : Number(stdout.trim());
      resolveP(Number.isFinite(kb) ? kb / 1024 : 0);
    });
  });
}

// ---- a small PNG, generated here so the test needs no image file ----------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// 64x64: red on the left half, blue on the right half.
export function makeTestPng(): Buffer {
  const w = 64;
  const h = 64;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0; // filter type: none
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const left = x < w / 2;
      raw[o] = left ? 255 : 0;
      raw[o + 1] = 0;
      raw[o + 2] = left ? 0 : 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- helpers ---------------------------------------------------------------------------------------

function textOf(events: LLMStreamEvent[]): string {
  return events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');
}

async function main(): Promise<void> {
  const config = loadConfig(DEFAULT_CONFIG_PATH);
  const llamaCfg = config.llama;
  const manager = new LlamaManager({ config: llamaCfg, pidFile, log: (l) => log('llama', l) });
  const provider = createLlamaProvider({
    fetch,
    endpoint: () => manager.endpoint(),
    models: llamaCfg.models.map((m) => ({ id: m.id, displayName: m.displayName, capabilities: m.capabilities })),
    contextSize: llamaCfg.contextSize,
  });

  const summary: Record<string, unknown> = { model: MODEL_ID };
  let peak = 0;
  let sampler: NodeJS.Timeout | undefined;
  const results: Record<string, unknown> = {};

  try {
    const t0 = performance.now();
    const st = await manager.start(MODEL_ID);
    summary.loadSeconds = Math.round((performance.now() - t0) / 100) / 10;
    if (st.status !== 'ready') throw new Error(`model did not start: ${st.status === 'failed' ? st.reason : st.status}`);
    const pid = (JSON.parse(readFileSync(pidFile, 'utf8')) as { pid: number }).pid; // the manager writes a JSON record
    sampler = setInterval(() => {
      void rssMiB(pid).then((m) => {
        if (m > peak) peak = m;
      });
    }, 500);
    log('smoke', `model ready in ${summary.loadSeconds} s, pid ${pid}`);

    // 1. streamed reply, with tokens per second from the final usage and the stream duration
    {
      let firstAt = 0;
      const events: LLMStreamEvent[] = [];
      for await (const e of provider.stream({ model: MODEL_ID, messages: [{ role: 'user', content: [{ type: 'text', text: 'Count from one to ten, separated by commas, and nothing else.' }] }], maxOutputTokens: 120 })) {
        if (e.type === 'text_delta' && firstAt === 0) firstAt = performance.now();
        events.push(e);
      }
      const end = performance.now();
      const usage = events.find((e): e is Extract<LLMStreamEvent, { type: 'usage' }> => e.type === 'usage');
      const outTokens = usage?.outputTokens ?? 0;
      const genSeconds = (end - firstAt) / 1000;
      const tps = outTokens > 0 && genSeconds > 0 ? outTokens / genSeconds : 0;
      const counts: Record<string, number> = {};
      for (const e of events) counts[e.type] = (counts[e.type] ?? 0) + 1;
      const reasoning = events.map((e) => (e.type === "reasoning_delta" ? e.text : "")).join("");
      results.streamedReply = { eventCounts: counts, reasoningChars: reasoning.length, reasoningPreview: reasoning.slice(0, 200), text: textOf(events).trim(), outputTokens: outTokens, tokensPerSecond: Math.round(tps * 10) / 10, finish: events.find((e) => e.type === 'finish') };
      log('1 stream', `"${textOf(events).trim()}" (${outTokens} tokens, ${Math.round(tps * 10) / 10} tok/s)`);
    }

    // 2. tool call through the agent loop: validated, executed once, result returned to the model
    {
      const tools = new ToolRegistry();
      tools.register({
        name: 'set_width',
        description: 'Set the width of the plate in millimetres.',
        inputSchema: {
          type: 'object',
          properties: { width_mm: { type: 'number', exclusiveMinimum: 0 } },
          required: ['width_mm'],
          additionalProperties: false,
        },
      });
      const calls: unknown[] = [];
      const executor: ToolExecutor = {
        async execute(call) {
          calls.push(call.input);
          return { ok: true, content: [{ type: 'text', text: 'Width set to 40 mm.' }] };
        },
      };
      const events: AgentEvent[] = [];
      let final: Message[] = [];
      let status = '';
      for await (const ev of runAgent({
        provider,
        model: MODEL_ID,
        system: 'You are a CAD assistant. Use the tools to change the model.',
        tools,
        executor,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Make the plate 40 mm wide with the set_width tool.' }] }],
        maxSteps: 4,
        maxOutputTokens: 300,
      })) {
        events.push(ev);
        if (ev.type === 'done') {
          final = ev.result.messages;
          status = ev.result.status;
        }
      }
      const resultMsgs = final.filter((m) => m.role === 'tool');
      const answer = final.filter((m) => m.role === 'assistant').at(-1);
      results.toolCall = { status, executorCalls: calls, toolResultReturned: resultMsgs.length > 0, finalText: answer ? answer.content.map((p) => (p.type === 'text' ? p.text : '')).join('') : '' };
      log('2 tool', `status=${status} executor input=${JSON.stringify(calls)} tool result returned=${resultMsgs.length > 0}`);
    }

    // 3. cancel: abort after the first tokens and time how long the stream takes to stop
    {
      const ac = new AbortController();
      let abortAt = 0;
      let endedAt = 0;
      let status = 'open';
      let count = 0;
      // Abort after five text chunks have arrived. The timer is only a safety net if none arrive.
      const abortNow = () => {
        if (abortAt) return;
        abortAt = performance.now();
        ac.abort();
      };
      const timer = setTimeout(abortNow, 30_000);
      for await (const e of provider.stream({ model: MODEL_ID, messages: [{ role: 'user', content: [{ type: 'text', text: 'Write a long story about a bridge, at least 800 words.' }] }], maxOutputTokens: 2000, signal: ac.signal })) {
        if (e.type === 'text_delta') {
          count += 1;
          if (count === 5) abortNow();
        }
        if (e.type === 'error') status = e.error.code;
        if (e.type === 'finish') status = e.reason;
      }
      clearTimeout(timer);
      endedAt = performance.now();
      results.cancel = {
        status,
        chunksBeforeCancel: count,
        msFromAbortToEnd: abortAt ? Math.round(endedAt - abortAt) : null,
      };
      log('3 cancel', JSON.stringify(results.cancel));
    }

    // 4. image description
    {
      const png = makeTestPng();
      const events = await collect(
        MODEL_ID,
        provider.stream({
          model: MODEL_ID,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: png.toString('base64') } },
                { type: 'text', text: 'Describe the colours and layout of this image in one short sentence.' },
              ],
            },
          ],
          maxOutputTokens: 80,
        }),
      );
      const text = events.message.content.map((p) => (p.type === 'text' ? p.text : '')).join('').trim();
      results.imageDescription = { pngBytes: png.length, text, finish: events.finish };
      log('4 image', `${png.length} byte PNG -> "${text}"`);
    }
  } finally {
    if (sampler) clearInterval(sampler);
    summary.peakRssMiB = Math.round(peak);
    const stopped = await manager.stop();
    summary.stopped = stopped.status;
  }
  summary.results = results;
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

main().catch((e: unknown) => {
  process.stderr.write(`smoke failed: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});

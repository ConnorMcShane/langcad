import type { KernelResult, RunRequest } from './messages';

const out = document.getElementById('out')!;
const mode = (new URLSearchParams(location.search).get('wasm') as RunRequest['wasmMode']) ?? 'default';

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
worker.onmessage = (ev: MessageEvent<KernelResult>) => {
  const result = ev.data;
  (window as unknown as { __result: KernelResult }).__result = result;
  out.textContent = JSON.stringify(result, null, 2);
};
worker.onerror = (e) => {
  (window as unknown as { __result: unknown }).__result = { ok: false, error: `worker error: ${e.message}` };
  out.textContent = `worker error: ${e.message}`;
};
const req: RunRequest = { type: 'run', wasmMode: mode };
worker.postMessage(req);

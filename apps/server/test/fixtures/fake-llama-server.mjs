// Stand-in for llama-server in tests. It parses the flags the manager passes, answers /health with
// 503 "Loading model" until the startup delay passes, then 200, and exits cleanly on SIGTERM.
// Behaviour is steered by environment variables:
//   FAKE_STARTUP_MS      time before /health returns 200 (default 200)
//   FAKE_MODE=crash      exit with an error at once, after writing a line to stderr
//   FAKE_IGNORE_TERM=1   ignore SIGTERM, so the manager must escalate to SIGKILL
//   FAKE_HOLD=1          run without listening (used to test orphan reclaim)
//   FAKE_ARGS_FILE       write the received argv, the key env value and the pid to this file
import { createServer } from 'node:http';
import { existsSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flag = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};
const port = Number(flag('--port'));
const host = flag('--host');
const model = flag('-m');

if (process.env.FAKE_ARGS_FILE) {
  writeFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify({ args, key: process.env.LLAMA_API_KEY ?? null, pid: process.pid }));
}
if (process.env.FAKE_MODE === 'crash') {
  process.stderr.write('error loading model: unsupported gguf version\n');
  process.exit(3);
}
if (!model || !existsSync(model)) {
  process.stderr.write(`error: cannot open model ${model}\n`);
  process.exit(2);
}
if (!process.env.LLAMA_API_KEY) {
  process.stderr.write('error: LLAMA_API_KEY not set\n');
  process.exit(4);
}
if (process.env.FAKE_IGNORE_TERM === '1') {
  process.on('SIGTERM', () => {});
} else {
  process.on('SIGTERM', () => process.exit(0));
}
if (process.env.FAKE_HOLD === '1') {
  setInterval(() => {}, 1000);
} else {
  const readyAt = Date.now() + Number(process.env.FAKE_STARTUP_MS ?? 200);
  const server = createServer((req, res) => {
    if (req.url === '/health') {
      if (Date.now() < readyAt) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 503, message: 'Loading model', type: 'unavailable_error' } }));
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"status":"ok"}');
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.listen(port, host);
}

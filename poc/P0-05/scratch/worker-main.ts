import { Worker } from 'node:worker_threads';
const w = new Worker(new URL('./worker-solve.ts', import.meta.url), { execArgv: ['--experimental-strip-types'] });
w.on('message', (m) => { console.log('from worker:', JSON.stringify(m)); w.terminate(); });
w.on('error', (e) => { console.error('worker error', e); process.exit(1); });

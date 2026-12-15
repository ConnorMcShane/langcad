// Child process for the exit-handling tests. It starts one model through LlamaManager and waits.
// Configuration arrives in environment variables so the test controls every path.
import { readFileSync } from 'node:fs';
import { LlamaManager, installExitHandlers } from '../../src/index.js';
import type { AiConfig } from '../../src/config.js';

const config = JSON.parse(readFileSync(process.env.RUNNER_CONFIG as string, 'utf8')) as AiConfig['llama'];
const manager = new LlamaManager({ config, pidFile: process.env.RUNNER_PIDFILE as string, healthPollMs: 50, stopGraceMs: 500 });
installExitHandlers(manager, () => process.exit(0));
const st = await manager.start(process.env.RUNNER_MODEL as string);
process.stdout.write(`READY ${st.status}\n`);
setInterval(() => undefined, 1000);

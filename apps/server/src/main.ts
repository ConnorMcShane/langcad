// Entry point for the local AI backend. Binds to 127.0.0.1 only.
// Run with: npm run dev:ai (from the repository root).

import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LLMProvider, ProviderId } from '@cad/ai';
import { loadConfig, BIND_HOST } from './config.js';
import { createApp } from './app.js';
import { createConnector } from './connector.js';
import { createKeyStore } from './keys.js';
import { createLogger } from './logger.js';
import { LlamaManager, installExitHandlers } from './llama/manager.js';
import { createAnthropicProvider } from './adapters/anthropic.js';
import { createOpenAIProvider } from './adapters/openai.js';
import { createLlamaProvider } from './adapters/llamacpp.js';

const serverDir = dirname(fileURLToPath(import.meta.url));

export function main(): void {
  const config = loadConfig();
  const keys = createKeyStore({ env: process.env, keychainService: config.keychainService });
  const logger = createLogger(undefined, () => keys.knownSecrets());
  const log = (line: string) => logger.info(line);

  const llama = new LlamaManager({
    config: config.llama,
    pidFile: join(serverDir, '..', '.run', 'llama-server.pid'),
    log,
  });

  const providers: Partial<Record<ProviderId, LLMProvider>> = {
    anthropic: createAnthropicProvider({
      fetch,
      keys,
      baseUrl: config.providers.anthropic.baseUrl,
      anthropicVersion: config.providers.anthropic.anthropicVersion,
    }),
    openai: createOpenAIProvider({ fetch, keys, baseUrl: config.providers.openai.baseUrl }),
    llamacpp: createLlamaProvider({
      fetch,
      endpoint: () => llama.endpoint(),
      models: config.llama.models.map((m) => ({ id: m.id, displayName: m.displayName, capabilities: m.capabilities, ...(m.contextSize !== undefined ? { contextSize: m.contextSize } : {}), ...(m.thinkingTokens !== undefined ? { thinkingTokens: m.thinkingTokens } : {}) })),
      contextSize: config.llama.contextSize,
    }),
  };

  const connector = createConnector({
    load: async () => {
      const { CadWorkbench, designInstructions } = await import('@cad/engine');
      return { tools: CadWorkbench.tools(), guide: designInstructions() };
    },
  });
  const app = createApp({ config, keys, providers, llama, logger, connector });
  const server = createServer((req, res) => void app.handle(req, res));
  server.headersTimeout = 30_000;
  server.requestTimeout = 0; // streams can run for minutes; the per-request abort handles hangs

  installExitHandlers(llama, (sig) => {
    logger.info(`received ${sig}, stopping`);
    app.cancelAll();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });

  // Reclaim a leftover llama-server from an earlier backend before accepting requests. Identified by exact
  // binary path and recorded start time; anything else is left alone.
  llama
    .reclaimAtStartup()
    .catch((e: unknown) => logger.info(`could not check for an orphaned llama-server: ${e instanceof Error ? e.message : String(e)}`))
    .finally(() => {
      server.listen(config.server.port, BIND_HOST, () => {
        logger.info(`AI backend listening on http://${BIND_HOST}:${config.server.port} (loopback only)`);
      });
    });
}

const isEntry = process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isEntry) main();

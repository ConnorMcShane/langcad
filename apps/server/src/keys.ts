// API keys come from environment variables or the macOS Keychain. They are read per use, cached nowhere,
// and never returned by any endpoint. Only "where it came from" is reported.

import { execFile } from 'node:child_process';
import type { ProviderId } from '@cad/ai';

export type KeySource = 'env' | 'keychain' | 'none';

export interface KeyStore {
  // Returns the key and where it was found. Undefined when no source has it.
  lookup(provider: 'anthropic' | 'openai'): Promise<{ key: string; source: 'env' | 'keychain' } | undefined>;
  // Every key value this store has returned, so logs and error text can be scrubbed.
  knownSecrets(): string[];
}

export const ENV_NAMES = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY' } as const;

export type SecurityRunner = (service: string, account: string) => Promise<string | undefined>;

// Reads a generic password with the `security` tool. No shell is involved: arguments are passed as an array.
export const keychainRunner =
  (): SecurityRunner =>
  (service, account) =>
    new Promise((resolveP) => {
      execFile(
        '/usr/bin/security',
        ['find-generic-password', '-s', service, '-a', account, '-w'],
        { timeout: 5000, maxBuffer: 64 * 1024 },
        (err, stdout) => {
          if (err) return resolveP(undefined); // not found, locked, or not macOS
          const v = stdout.replace(/\r?\n$/, '');
          resolveP(v === '' ? undefined : v);
        },
      );
    });

export function createKeyStore(opts: {
  env: NodeJS.ProcessEnv;
  keychainService: string;
  runKeychain?: SecurityRunner;
}): KeyStore {
  const seen = new Set<string>();
  const runKeychain = opts.runKeychain ?? (process.platform === 'darwin' ? keychainRunner() : async () => undefined);
  return {
    async lookup(provider) {
      const fromEnv = opts.env[ENV_NAMES[provider]];
      if (fromEnv && fromEnv.trim() !== '') {
        seen.add(fromEnv.trim());
        return { key: fromEnv.trim(), source: 'env' };
      }
      const fromKeychain = await runKeychain(opts.keychainService, provider);
      if (fromKeychain) {
        seen.add(fromKeychain);
        return { key: fromKeychain, source: 'keychain' };
      }
      return undefined;
    },
    knownSecrets: () => [...seen],
  };
}

// Keys of the form that the child llama-server process must never inherit.
export function scrubbedEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (/(KEY|TOKEN|SECRET|PASSWORD)/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export function isCloud(p: ProviderId): p is 'anthropic' | 'openai' {
  return p === 'anthropic' || p === 'openai';
}

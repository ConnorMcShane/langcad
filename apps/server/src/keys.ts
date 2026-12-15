// API keys come from environment variables or the macOS Keychain. Only the presence of a Keychain item is cached,
// never the key value. Keys are read on use and never returned by any endpoint. Only "where it came from" is reported.

import { execFile } from 'node:child_process';
import type { ProviderId } from '@cad/ai';

export type KeySource = 'env' | 'keychain' | 'none';

export interface KeyStore {
  // Where a key comes from, without the key. Uses the cached presence, so health checks do not read the Keychain.
  status(provider: 'anthropic' | 'openai'): Promise<KeySource>;
  // Returns the key for one request. Reads the environment, then the Keychain only if presence says it may be there.
  lookup(provider: 'anthropic' | 'openai'): Promise<{ key: string; source: 'env' | 'keychain' } | undefined>;
  // Forgets the cached presence. The next status or lookup checks again. Call after an auth error.
  invalidate(provider: 'anthropic' | 'openai'): void;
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
  // Presence of a Keychain item, per provider. 'unknown' means not yet checked since the last invalidate.
  const keychainPresence = new Map<'anthropic' | 'openai', 'present' | 'absent'>();

  const envKey = (provider: 'anthropic' | 'openai'): string | undefined => {
    const v = opts.env[ENV_NAMES[provider]];
    return v && v.trim() !== '' ? v.trim() : undefined;
  };

  return {
    async status(provider) {
      const fromEnv = envKey(provider);
      if (fromEnv !== undefined) {
        seen.add(fromEnv); // scrubbing must know the value even when only status was asked
        return 'env';
      }
      let presence = keychainPresence.get(provider);
      if (presence === undefined) {
        const found = await runKeychain(opts.keychainService, provider);
        if (found) seen.add(found);
        presence = found ? 'present' : 'absent';
        keychainPresence.set(provider, presence);
      }
      return presence === 'present' ? 'keychain' : 'none';
    },
    async lookup(provider) {
      const fromEnv = envKey(provider);
      if (fromEnv !== undefined) {
        seen.add(fromEnv);
        return { key: fromEnv, source: 'env' };
      }
      if (keychainPresence.get(provider) === 'absent') return undefined;
      // Presence says the item may exist: read the value now, on use.
      const fromKeychain = await runKeychain(opts.keychainService, provider);
      keychainPresence.set(provider, fromKeychain ? 'present' : 'absent');
      if (fromKeychain) {
        seen.add(fromKeychain);
        return { key: fromKeychain, source: 'keychain' };
      }
      return undefined;
    },
    invalidate(provider) {
      keychainPresence.delete(provider);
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

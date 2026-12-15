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
  // How long an "absent" Keychain result is trusted before the item is looked for again. Default one minute.
  absentRecheckMs?: number;
  now?: () => number;
}): KeyStore {
  const seen = new Set<string>();
  const runKeychain = opts.runKeychain ?? (process.platform === 'darwin' ? keychainRunner() : async () => undefined);
  const absentRecheckMs = opts.absentRecheckMs ?? 60_000;
  const now = opts.now ?? Date.now;
  // Keychain presence per provider. A present item is trusted until an auth error invalidates it. An absent one
  // is trusted for absentRecheckMs, so a key added later is found without reading the Keychain on every call.
  const presence = new Map<'anthropic' | 'openai', { state: 'present' | 'absent'; at: number }>();

  const envKey = (provider: 'anthropic' | 'openai'): string | undefined => {
    const v = opts.env[ENV_NAMES[provider]];
    return v && v.trim() !== '' ? v.trim() : undefined;
  };

  // Runs the Keychain and records what it found. Returns the value, if any.
  const check = async (provider: 'anthropic' | 'openai'): Promise<string | undefined> => {
    const found = await runKeychain(opts.keychainService, provider);
    if (found) seen.add(found);
    presence.set(provider, { state: found ? 'present' : 'absent', at: now() });
    return found || undefined;
  };

  // True when the cached absent result is too old to trust.
  const absentExpired = (provider: 'anthropic' | 'openai'): boolean => {
    const e = presence.get(provider);
    return e !== undefined && e.state === 'absent' && now() - e.at >= absentRecheckMs;
  };

  return {
    async status(provider) {
      const fromEnv = envKey(provider);
      if (fromEnv !== undefined) {
        seen.add(fromEnv); // scrubbing must know the value even when only status was asked
        return 'env';
      }
      const e = presence.get(provider);
      if (e === undefined || absentExpired(provider)) {
        return (await check(provider)) ? 'keychain' : 'none';
      }
      return e.state === 'present' ? 'keychain' : 'none';
    },
    async lookup(provider) {
      const fromEnv = envKey(provider);
      if (fromEnv !== undefined) {
        seen.add(fromEnv);
        return { key: fromEnv, source: 'env' };
      }
      const e = presence.get(provider);
      // Absent and still fresh: no Keychain read. Otherwise read the value now, on use.
      if (e !== undefined && e.state === 'absent' && !absentExpired(provider)) return undefined;
      const fromKeychain = await check(provider);
      return fromKeychain ? { key: fromKeychain, source: 'keychain' } : undefined;
    },
    invalidate(provider) {
      presence.delete(provider);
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

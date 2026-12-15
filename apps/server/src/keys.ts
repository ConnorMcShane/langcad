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

/**
 * The two ways this file touches the Keychain. `exists` asks whether an item is there and never returns its value,
 * so it can run for a health check. `read` returns the value and runs only when a chat request needs the key.
 */
export interface KeychainAccess {
  exists(service: string, account: string): Promise<boolean>;
  read(service: string, account: string): Promise<string | undefined>;
}

// Runs the macOS security tool. No shell is involved: arguments are passed as an array.
function runSecurity(args: string[]): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolveP) => {
    execFile('/usr/bin/security', args, { timeout: 5000, maxBuffer: 64 * 1024 }, (err, stdout) => {
      resolveP({ ok: !err, stdout: err ? '' : String(stdout) });
    });
  });
}

export type SecurityCall = (args: string[]) => Promise<{ ok: boolean; stdout: string }>;

export const keychainAccess = (run: SecurityCall = runSecurity): KeychainAccess => ({
  async exists(service, account) {
    // Without -w the tool prints the item's attributes only. The secret is not requested.
    const r = await run(['find-generic-password', '-s', service, '-a', account]);
    return r.ok;
  },
  async read(service, account) {
    const r = await run(['find-generic-password', '-s', service, '-a', account, '-w']);
    if (!r.ok) return undefined; // not found, locked, or not macOS
    const v = r.stdout.replace(/\r?\n$/, '');
    return v === '' ? undefined : v;
  },
});

const noKeychain: KeychainAccess = {
  exists: async () => false,
  read: async () => undefined,
};

export function createKeyStore(opts: {
  env: NodeJS.ProcessEnv;
  keychainService: string;
  keychain?: KeychainAccess;
  // How long an "absent" Keychain result is trusted before the item is looked for again. Default one minute.
  absentRecheckMs?: number;
  now?: () => number;
}): KeyStore {
  const seen = new Set<string>();
  const keychain = opts.keychain ?? (process.platform === 'darwin' ? keychainAccess() : noKeychain);
  const absentRecheckMs = opts.absentRecheckMs ?? 60_000;
  const now = opts.now ?? Date.now;
  // Keychain presence per provider. A present item is trusted until an auth error invalidates it. An absent one
  // is trusted for absentRecheckMs, so a key added later is found without a Keychain call on every request.
  const presence = new Map<'anthropic' | 'openai', { state: 'present' | 'absent'; at: number }>();

  const envKey = (provider: 'anthropic' | 'openai'): string | undefined => {
    const v = opts.env[ENV_NAMES[provider]];
    return v && v.trim() !== '' ? v.trim() : undefined;
  };

  // True when the cached absent result is too old to trust.
  const absentExpired = (provider: 'anthropic' | 'openai'): boolean => {
    const e = presence.get(provider);
    return e !== undefined && e.state === 'absent' && now() - e.at >= absentRecheckMs;
  };

  const checkPresence = async (provider: 'anthropic' | 'openai'): Promise<boolean> => {
    const found = await keychain.exists(opts.keychainService, provider);
    presence.set(provider, { state: found ? 'present' : 'absent', at: now() });
    return found;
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
        return (await checkPresence(provider)) ? 'keychain' : 'none';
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
      // Absent and still fresh: no Keychain call at all.
      if (e !== undefined && e.state === 'absent' && !absentExpired(provider)) return undefined;
      // The value is needed for this request, so it is read now and only now.
      const value = await keychain.read(opts.keychainService, provider);
      presence.set(provider, { state: value ? 'present' : 'absent', at: now() });
      if (!value) return undefined;
      seen.add(value);
      return { key: value, source: 'keychain' };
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

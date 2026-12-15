// API keys come from environment variables or the macOS Keychain. Only the presence of a Keychain item is cached,
// never the key value. Keys are read on use and never returned by any endpoint. Only "where it came from" is reported.

import { execFile } from 'node:child_process';
import type { ProviderId } from '@cad/ai';

/** Where a key comes from. 'unavailable' means the Keychain could not be asked: it is locked, or access was denied. */
export type KeySource = 'env' | 'keychain' | 'none' | 'unavailable';

export interface KeyStore {
  // Where a key comes from, without the key. Uses the cached presence, so health checks do not read the Keychain.
  status(provider: 'anthropic' | 'openai'): Promise<KeySource>;
  // Returns the key for one request. Reads the environment, then the Keychain only if presence says it may be there.
  lookup(provider: 'anthropic' | 'openai'): Promise<{ key: string; source: 'env' | 'keychain' } | undefined>;
  // Why there is no key, for an error message: the Keychain could not be read, or no key exists at all.
  missingReason(provider: 'anthropic' | 'openai'): 'absent' | 'unavailable';
  // Forgets the cached presence. The next status or lookup checks again. Call after an auth error.
  invalidate(provider: 'anthropic' | 'openai'): void;
  // Every key value this store has returned, so logs and error text can be scrubbed.
  knownSecrets(): string[];
}

export const ENV_NAMES = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY' } as const;

/** Whether an item exists. 'unavailable' covers a locked Keychain, denied access and any other failure to ask. */
export type KeychainPresence = 'present' | 'absent' | 'unavailable';

/** The result of reading an item's value. */
export type KeychainValue = { kind: 'value'; value: string } | { kind: 'absent' } | { kind: 'unavailable' };

/**
 * The two ways this file touches the Keychain. `exists` asks whether an item is there and never returns its value,
 * so it can run for a health check. `read` returns the value and runs only when a chat request needs the key.
 */
export interface KeychainAccess {
  exists(service: string, account: string): Promise<KeychainPresence>;
  read(service: string, account: string): Promise<KeychainValue>;
}

/** The result of one run of the macOS security tool. `code` is its exit status, when it ran at all. */
export interface SecurityResult {
  ok: boolean;
  stdout: string;
  code?: number;
}

export type SecurityCall = (args: string[]) => Promise<SecurityResult>;

// Runs the macOS security tool. No shell is involved: arguments are passed as an array.
function runSecurity(args: string[]): Promise<SecurityResult> {
  return new Promise((resolveP) => {
    execFile('/usr/bin/security', args, { timeout: 5000, maxBuffer: 64 * 1024 }, (err, stdout) => {
      if (!err) return resolveP({ ok: true, stdout: String(stdout) });
      const code = typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : undefined;
      resolveP({ ok: false, stdout: '', ...(code !== undefined ? { code } : {}) });
    });
  });
}

/**
 * The Security framework's "item not found" status (errSecItemNotFound) reaches the tool as exit status 44. Any other
 * failure, such as a locked Keychain (36) or denied access (51, or 128 when the prompt is cancelled), means the item may
 * exist but could not be asked about. Those are reported as unavailable, never as "no key".
 */
const EXIT_NOT_FOUND = 44;

export const keychainAccess = (run: SecurityCall = runSecurity): KeychainAccess => ({
  async exists(service, account) {
    // Without -w the tool prints the item's attributes only. The secret is not requested.
    const r = await run(['find-generic-password', '-s', service, '-a', account]);
    if (r.ok) return 'present';
    return r.code === EXIT_NOT_FOUND ? 'absent' : 'unavailable';
  },
  async read(service, account) {
    const r = await run(['find-generic-password', '-s', service, '-a', account, '-w']);
    if (!r.ok) return r.code === EXIT_NOT_FOUND ? { kind: 'absent' } : { kind: 'unavailable' };
    const v = r.stdout.replace(/\r?\n$/, '');
    return v === '' ? { kind: 'absent' } : { kind: 'value', value: v };
  },
});

const noKeychain: KeychainAccess = {
  exists: async () => 'absent',
  read: async () => ({ kind: 'absent' }),
};

/** The text for a missing key, so the user can tell a locked Keychain from a key that was never set. */
export function missingKeyMessage(keys: KeyStore, provider: 'anthropic' | 'openai', name: string, absentDetail = ' is configured'): string {
  return keys.missingReason(provider) === 'unavailable'
    ? `The macOS Keychain is locked or access to the ${name} key was denied.`
    : `no ${name} API key${absentDetail}`;
}

export function createKeyStore(opts: {
  env: NodeJS.ProcessEnv;
  keychainService: string;
  keychain?: KeychainAccess;
  // How long an "absent" or "unavailable" Keychain result is trusted before it is asked again. Default one minute.
  absentRecheckMs?: number;
  now?: () => number;
}): KeyStore {
  const seen = new Set<string>();
  const keychain = opts.keychain ?? (process.platform === 'darwin' ? keychainAccess() : noKeychain);
  const absentRecheckMs = opts.absentRecheckMs ?? 60_000;
  const now = opts.now ?? Date.now;
  // Keychain presence per provider. A present item is trusted until an auth error invalidates it. An absent or
  // unavailable result is trusted for absentRecheckMs, so a key added later is found without a Keychain call on every
  // request, and a locked Keychain is not asked again on every health check.
  type Known = 'present' | 'absent' | 'unavailable';
  const presence = new Map<'anthropic' | 'openai', { state: Known; at: number }>();

  const envKey = (provider: 'anthropic' | 'openai'): string | undefined => {
    const v = opts.env[ENV_NAMES[provider]];
    return v && v.trim() !== '' ? v.trim() : undefined;
  };

  const isStale = (provider: 'anthropic' | 'openai'): boolean => {
    const e = presence.get(provider);
    return e !== undefined && e.state !== 'present' && now() - e.at >= absentRecheckMs;
  };

  const setPresence = (provider: 'anthropic' | 'openai', state: Known) => presence.set(provider, { state, at: now() });

  const checkPresence = async (provider: 'anthropic' | 'openai'): Promise<Known> => {
    const found = await keychain.exists(opts.keychainService, provider);
    setPresence(provider, found);
    return found;
  };

  const statusOfKnown = (state: Known): KeySource => (state === 'present' ? 'keychain' : state === 'absent' ? 'none' : 'unavailable');

  return {
    async status(provider) {
      const fromEnv = envKey(provider);
      if (fromEnv !== undefined) {
        seen.add(fromEnv); // scrubbing must know the value even when only status was asked
        return 'env';
      }
      const e = presence.get(provider);
      if (e === undefined || isStale(provider)) return statusOfKnown(await checkPresence(provider));
      return statusOfKnown(e.state);
    },
    async lookup(provider) {
      const fromEnv = envKey(provider);
      if (fromEnv !== undefined) {
        seen.add(fromEnv);
        return { key: fromEnv, source: 'env' };
      }
      const e = presence.get(provider);
      // Absent or unavailable and still fresh: no Keychain call at all.
      if (e !== undefined && e.state !== 'present' && !isStale(provider)) return undefined;
      // The value is needed for this request, so it is read now and only now.
      const read = await keychain.read(opts.keychainService, provider);
      if (read.kind === 'value') {
        setPresence(provider, 'present');
        seen.add(read.value);
        return { key: read.value, source: 'keychain' };
      }
      setPresence(provider, read.kind === 'absent' ? 'absent' : 'unavailable');
      return undefined;
    },
    missingReason(provider) {
      return presence.get(provider)?.state === 'unavailable' ? 'unavailable' : 'absent';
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

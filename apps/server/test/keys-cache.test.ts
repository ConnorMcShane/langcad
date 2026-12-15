// Keychain use. Presence is checked with `exists` (no secret is requested) and cached. The value is read with `read`,
// and only when a chat request needs the key. Every test injects a fake; the real Keychain is never touched.
import { describe, expect, it } from 'vitest';
import { createKeyStore, keychainAccess, type KeychainAccess } from '../src/keys.js';

/** A fake Keychain that counts each kind of call. `value` may change between calls. */
function fakeKeychain(initial: { value?: string } = {}) {
  const state = { value: initial.value as string | undefined, exists: 0, read: 0 };
  const access: KeychainAccess = {
    exists: async () => {
      state.exists += 1;
      return state.value !== undefined;
    },
    read: async () => {
      state.read += 1;
      return state.value;
    },
  };
  return { access, state };
}

describe('key store checks presence without reading the value (item 10, item 4)', () => {
  it('asks the Keychain for presence once, however many health checks run, and never reads the value', async () => {
    const kc = fakeKeychain({ value: 'sk-kc-KEY-333333333' });
    const store = createKeyStore({ env: {}, keychainService: 'svc', keychain: kc.access });
    for (let i = 0; i < 5; i += 1) expect(await store.status('openai')).toBe('keychain');
    expect(kc.state.exists).toBe(1);
    expect(kc.state.read).toBe(0);
    expect(store.knownSecrets()).toEqual([]);
  });

  it('makes no Keychain call on chat use when presence is cached as none', async () => {
    const kc = fakeKeychain();
    const store = createKeyStore({ env: {}, keychainService: 'svc', keychain: kc.access });
    expect(await store.status('anthropic')).toBe('none');
    expect(await store.lookup('anthropic')).toBeUndefined();
    expect(await store.lookup('anthropic')).toBeUndefined();
    expect(kc.state).toEqual({ value: undefined, exists: 1, read: 0 });
  });

  it('reads the value on each use when presence is cached as keychain, and never reports it through status', async () => {
    const kc = fakeKeychain({ value: 'sk-kc-KEY-444444444' });
    const store = createKeyStore({ env: {}, keychainService: 'svc', keychain: kc.access });
    expect(await store.status('openai')).toBe('keychain');
    expect(await store.lookup('openai')).toEqual({ key: 'sk-kc-KEY-444444444', source: 'keychain' });
    expect(await store.lookup('openai')).toEqual({ key: 'sk-kc-KEY-444444444', source: 'keychain' });
    expect(kc.state.exists).toBe(1);
    expect(kc.state.read).toBe(2);
    expect(await store.status('openai')).toBe('keychain');
    expect(kc.state.read).toBe(2);
  });

  it('re-checks presence after invalidate, for example after an auth error', async () => {
    const kc = fakeKeychain();
    const store = createKeyStore({ env: {}, keychainService: 'svc', keychain: kc.access });
    expect(await store.status('openai')).toBe('none');
    kc.state.value = 'sk-kc-KEY-555555555';
    expect(await store.status('openai')).toBe('none'); // still cached
    store.invalidate('openai');
    expect(await store.status('openai')).toBe('keychain');
    expect(kc.state.exists).toBe(2);
    expect(kc.state.read).toBe(0);
  });

  it('prefers the environment and makes no Keychain call when the env var is set', async () => {
    const kc = fakeKeychain({ value: 'sk-kc-KEY-666666666' });
    const store = createKeyStore({ env: { OPENAI_API_KEY: 'sk-env-KEY-777777777' }, keychainService: 'svc', keychain: kc.access });
    expect(await store.status('openai')).toBe('env');
    expect(await store.lookup('openai')).toEqual({ key: 'sk-env-KEY-777777777', source: 'env' });
    expect(kc.state.exists).toBe(0);
    expect(kc.state.read).toBe(0);
  });
});

describe('an absent Keychain item is re-checked later (follow-up 1)', () => {
  it('finds a key added after an earlier absent check, once the recheck interval has passed', async () => {
    const kc = fakeKeychain();
    let clock = 1_000_000;
    const store = createKeyStore({ env: {}, keychainService: 'svc', absentRecheckMs: 60_000, now: () => clock, keychain: kc.access });
    expect(await store.status('openai')).toBe('none');
    kc.state.value = 'sk-kc-KEY-888888888';
    // Within the interval: no new Keychain call, so no repeated prompting.
    clock += 30_000;
    expect(await store.status('openai')).toBe('none');
    expect(await store.lookup('openai')).toBeUndefined();
    expect(kc.state.exists + kc.state.read).toBe(1);
    // After the interval: a chat call reads the key, and a listing sees it.
    clock += 31_000;
    expect(await store.lookup('openai')).toEqual({ key: 'sk-kc-KEY-888888888', source: 'keychain' });
    expect(await store.status('openai')).toBe('keychain');
    expect(kc.state.read).toBe(1);
  });

  it('a listing after the interval re-checks an absent item too', async () => {
    const kc = fakeKeychain();
    let clock = 0;
    const store = createKeyStore({ env: {}, keychainService: 'svc', absentRecheckMs: 1_000, now: () => clock, keychain: kc.access });
    expect(await store.status('anthropic')).toBe('none');
    kc.state.value = 'sk-kc-KEY-999999999';
    clock = 1_001;
    expect(await store.status('anthropic')).toBe('keychain');
  });
});

describe('a Keychain value that disappears is not reported as present', () => {
  it('treats an empty or missing value on use as absent', async () => {
    const kc = fakeKeychain({ value: 'sk-kc-KEY-101010101' });
    const store = createKeyStore({ env: {}, keychainService: 'svc', keychain: kc.access });
    expect(await store.status('openai')).toBe('keychain');
    kc.state.value = undefined;
    expect(await store.lookup('openai')).toBeUndefined();
    expect(await store.status('openai')).toBe('none');
  });
});

describe('the macOS access never asks for the secret when only presence is needed', () => {
  it('builds exists without -w and read with -w, through an injected security runner', async () => {
    const calls: string[][] = [];
    const access = keychainAccess(async (args) => {
      calls.push(args);
      return { ok: true, stdout: args.includes('-w') ? 'sk-fake-KEY-121212121\n' : 'attributes only' };
    });
    expect(await access.exists('svc', 'openai')).toBe(true);
    expect(calls[0]).toEqual(['find-generic-password', '-s', 'svc', '-a', 'openai']);
    expect(await access.read('svc', 'openai')).toBe('sk-fake-KEY-121212121');
    expect(calls[1]).toEqual(['find-generic-password', '-s', 'svc', '-a', 'openai', '-w']);
  });

  it('treats a failed or empty answer as absent', async () => {
    const access = keychainAccess(async () => ({ ok: false, stdout: '' }));
    expect(await access.exists('svc', 'openai')).toBe(false);
    expect(await access.read('svc', 'openai')).toBeUndefined();
    const empty = keychainAccess(async () => ({ ok: true, stdout: '\n' }));
    expect(await empty.read('svc', 'openai')).toBeUndefined();
  });
});

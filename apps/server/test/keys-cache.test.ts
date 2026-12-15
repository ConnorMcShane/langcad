// Review item 10: Keychain is not read on every health or chat call. Presence is cached, the key is read on use,
// and the cache is refreshed on demand or after an auth error.
import { describe, expect, it } from 'vitest';
import { createKeyStore } from '../src/keys.js';

function counting(value: string | undefined) {
  let runs = 0;
  return {
    get runs() {
      return runs;
    },
    run: async () => {
      runs += 1;
      return value;
    },
  };
}

describe('key store caches presence (item 10)', () => {
  it('reads the Keychain once for status, however many health checks run', async () => {
    const kc = counting('sk-kc-KEY-333333333');
    const store = createKeyStore({ env: {}, keychainService: 'svc', runKeychain: kc.run });
    for (let i = 0; i < 5; i += 1) expect(await store.status('openai')).toBe('keychain');
    expect(kc.runs).toBe(1);
  });

  it('does not read the Keychain on chat use when the cached presence is none', async () => {
    const kc = counting(undefined);
    const store = createKeyStore({ env: {}, keychainService: 'svc', runKeychain: kc.run });
    expect(await store.status('anthropic')).toBe('none');
    expect(await store.lookup('anthropic')).toBeUndefined();
    expect(await store.lookup('anthropic')).toBeUndefined();
    expect(kc.runs).toBe(1);
  });

  it('reads the key on use when presence is cached as keychain, and never reports it through status', async () => {
    const kc = counting('sk-kc-KEY-444444444');
    const store = createKeyStore({ env: {}, keychainService: 'svc', runKeychain: kc.run });
    expect(await store.status('openai')).toBe('keychain');
    expect(await store.lookup('openai')).toEqual({ key: 'sk-kc-KEY-444444444', source: 'keychain' });
    expect(await store.lookup('openai')).toEqual({ key: 'sk-kc-KEY-444444444', source: 'keychain' });
    expect(kc.runs).toBe(3);
  });

  it('re-checks after invalidate, for example after an auth error', async () => {
    let value: string | undefined = undefined;
    let runs = 0;
    const store = createKeyStore({
      env: {},
      keychainService: 'svc',
      runKeychain: async () => {
        runs += 1;
        return value;
      },
    });
    expect(await store.status('openai')).toBe('none');
    value = 'sk-kc-KEY-555555555';
    expect(await store.status('openai')).toBe('none'); // still cached
    store.invalidate('openai');
    expect(await store.status('openai')).toBe('keychain');
    expect(runs).toBe(2);
  });

  it('prefers the environment and never runs the Keychain when the env var is set', async () => {
    const kc = counting('sk-kc-KEY-666666666');
    const store = createKeyStore({ env: { OPENAI_API_KEY: 'sk-env-KEY-777777777' }, keychainService: 'svc', runKeychain: kc.run });
    expect(await store.status('openai')).toBe('env');
    expect(await store.lookup('openai')).toEqual({ key: 'sk-env-KEY-777777777', source: 'env' });
    expect(kc.runs).toBe(0);
  });
});

describe('an absent Keychain item is re-checked later (follow-up 1)', () => {
  it('finds a key added after an earlier absent check, once the recheck interval has passed', async () => {
    let value: string | undefined;
    let runs = 0;
    let clock = 1_000_000;
    const store = createKeyStore({
      env: {},
      keychainService: 'svc',
      absentRecheckMs: 60_000,
      now: () => clock,
      runKeychain: async () => {
        runs += 1;
        return value;
      },
    });
    expect(await store.status('openai')).toBe('none');
    value = 'sk-kc-KEY-888888888';
    // Within the interval: no new Keychain read, so no repeated prompting.
    clock += 30_000;
    expect(await store.status('openai')).toBe('none');
    expect(await store.lookup('openai')).toBeUndefined();
    expect(runs).toBe(1);
    // After the interval: a chat call and a listing both see the key.
    clock += 31_000;
    expect(await store.lookup('openai')).toEqual({ key: 'sk-kc-KEY-888888888', source: 'keychain' });
    expect(await store.status('openai')).toBe('keychain');
    expect(runs).toBe(2);
  });

  it('a listing after the interval re-checks an absent item too', async () => {
    let value: string | undefined;
    let clock = 0;
    const store = createKeyStore({ env: {}, keychainService: 'svc', absentRecheckMs: 1_000, now: () => clock, runKeychain: async () => value });
    expect(await store.status('anthropic')).toBe('none');
    value = 'sk-kc-KEY-999999999';
    clock = 1_001;
    expect(await store.status('anthropic')).toBe('keychain');
  });
});

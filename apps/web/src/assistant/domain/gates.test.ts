import { describe, expect, it } from 'vitest';
import type { GateInput } from './gates';
import { providerReady, sendGate } from './gates';
import type { LlamaView } from '../protocol/responses';

const ready: LlamaView = {
  state: { status: 'ready', modelId: 'gemma-4-e4b', port: 8181 },
  models: [{ id: 'gemma-4-e4b', displayName: 'Gemma', capabilities: {} as never, hasVision: true }],
};
const stopped: LlamaView = { state: { status: 'stopped' }, models: [] };

const base: GateInput = {
  online: true,
  backend: 'up',
  provider: 'llamacpp',
  model: 'gemma-4-e4b',
  providers: [{ id: 'llamacpp', displayName: 'Local', available: true }],
  local: ready,
  busy: false,
  hasText: true,
  imageCount: 0,
  imageCapable: true,
};

describe('sendGate', () => {
  it('allows a message when everything is ready', () => {
    expect(sendGate(base)).toEqual({ ok: true });
  });

  it('explains each reason in plain words', () => {
    const cases: Array<[Partial<GateInput>, string]> = [
      [{ busy: true }, 'A reply is already in progress.'],
      [{ hasText: false }, 'Type a message or attach an image.'],
      [{ backend: 'checking' }, 'Checking the assistant backend.'],
      [{ backend: 'down' }, 'The assistant backend is not running.'],
      [{ local: stopped }, 'The local model is not running. Start it first.'],
      [{ local: { state: { status: 'starting', modelId: 'gemma-4-e4b' }, models: [] } }, 'The local model is loading. Wait for it to finish.'],
      [{ provider: 'openai', model: '', providers: [{ id: 'openai', displayName: 'OpenAI', available: true }] }, 'Load the model list for OpenAI first.'],
      [{ provider: 'anthropic', providers: [{ id: 'anthropic', displayName: 'Anthropic', available: false, reason: 'Keychain locked or access denied' }] }, "Anthropic's key could not be read: the macOS Keychain is locked or access was denied."],
      [{ imageCount: 1, imageCapable: false }, 'The selected model cannot read images. Remove the images or choose a model that can.'],
    ];
    for (const [patch, reason] of cases) {
      expect(sendGate({ ...base, ...patch })).toEqual({ ok: false, reason });
    }
  });

  it('refuses a cloud model while offline, and a cloud model without a key', () => {
    const cloud: Partial<GateInput> = {
      provider: 'anthropic',
      model: 'claude-x',
      providers: [{ id: 'anthropic', displayName: 'Anthropic', available: false, reason: 'no API key' }],
    };
    expect(sendGate({ ...base, ...cloud, online: false })).toEqual({ ok: false, reason: 'You are offline. Cloud models need an internet connection.' });
    expect(sendGate({ ...base, ...cloud })).toEqual({ ok: false, reason: 'Anthropic has no API key on the backend.' });
  });

  it('lets a cloud model through when the backend reports a key', () => {
    const r = providerReady({
      provider: 'openai',
      model: 'gpt-x',
      online: true,
      local: stopped,
      providers: [{ id: 'openai', displayName: 'OpenAI', available: true }],
    });
    expect(r).toEqual({ ok: true });
  });

  it('does not let a loaded model of another name stand in for the chosen one', () => {
    expect(sendGate({ ...base, model: 'qwen3.5-9b' }).ok).toBe(false);
  });
});

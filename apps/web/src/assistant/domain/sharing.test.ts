import { describe, expect, it } from 'vitest';
import type { AttachedImage, ChatMessage } from './model';
import { includedCompanies, sentToCompanies } from './sharing';

function msg(role: 'user' | 'assistant', text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id: `${role}-${text}`, role, text, images: [], status: 'complete', notices: [], origin: 'llamacpp', ...extra };
}

describe('sentToCompanies', () => {
  it('counts a user message written for a company as sent to it, with its images', () => {
    const image: AttachedImage = { id: 'i', name: 'i.png', mediaType: 'image/png', bytes: 3, base64: 'QUJD', previewUrl: '', origin: 'anthropic' };
    const out = sentToCompanies([msg('user', 'hi', { origin: 'anthropic', images: [image] })]);
    expect(out.anthropic).toEqual({ messages: 1, images: 1 });
    expect(out.openai).toBeUndefined();
  });

  it('counts a local message that was included for a company as sent to it', () => {
    const out = sentToCompanies([msg('user', 'local', { origin: 'llamacpp', sharedWith: 'openai' })]);
    expect(out.openai).toEqual({ messages: 1, images: 0 });
  });

  it('does not count local messages that were not included, replies, or empty messages', () => {
    const out = sentToCompanies([
      msg('user', 'local only'),
      msg('assistant', 'a reply', { origin: 'anthropic' }),
      msg('user', '', { origin: 'anthropic' }),
    ]);
    expect(out).toEqual({});
  });
});

describe('includedCompanies', () => {
  it('lists each company that has an included message, in a fixed order', () => {
    const messages = [
      msg('user', 'a', { sharedWith: 'openai' }),
      msg('user', 'b', { sharedWith: 'anthropic' }),
      msg('user', 'c', { origin: 'anthropic' }),
    ];
    expect(includedCompanies(messages)).toEqual(['anthropic', 'openai']);
    expect(includedCompanies([msg('user', 'c', { origin: 'anthropic' })])).toEqual([]);
  });
});

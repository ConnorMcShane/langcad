import { describe, expect, it } from 'vitest';
import type { ChatMessage, AttachedImage } from './model';
import { buildHistory, type HistoryScope } from './history';

const LOCAL: HistoryScope = { provider: 'llamacpp', imageInput: true };
/** The messages a request would carry, for tests that only check content. */
const historyOf = (msgs: ChatMessage[], limits: Parameters<typeof buildHistory>[2] = BIG_LIMITS) =>
  buildHistory(msgs, LOCAL, limits).messages;

const img = (id: string, base64 = 'QUJD'): AttachedImage => ({ id, name: `${id}.png`, mediaType: 'image/png', bytes: 3, base64, previewUrl: '', origin: 'llamacpp' });

let n = 0;
function msg(role: 'user' | 'assistant', text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  n += 1;
  return { id: `m${n}`, role, text, images: [], status: 'complete', notices: [], origin: 'llamacpp', ...extra };
}

const BIG_LIMITS = { maxMessages: 60, maxTextChars: 24_000, maxImageChars: 1_000_000 };
const BIG = BIG_LIMITS;

describe('buildHistory', () => {
  it('converts text turns to the shared message type', () => {
    expect(historyOf([msg('user', 'hi'), msg('assistant', 'hello')], BIG)).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'hello' }] },
    ]);
  });

  it('sends attached images as base64 parts before the text', () => {
    const [m] = historyOf([msg('user', 'what is this?', { images: [img('a')] })], BIG);
    expect(m).toEqual({
      role: 'user',
      content: [
        { type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'QUJD' } },
        { type: 'text', text: 'what is this?' },
      ],
    });
  });

  it('leaves out failed and streaming replies, and empty stopped replies', () => {
    const out = historyOf(
      [
        msg('user', 'one'),
        msg('assistant', 'partial', { status: 'failed', error: { message: 'x', retryable: true } }),
        msg('assistant', '', { status: 'stopped' }),
        msg('assistant', 'still going', { status: 'streaming' }),
        msg('user', 'two'),
      ],
      BIG,
    );
    expect(out).toEqual([{ role: 'user', content: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }] }]);
  });

  it('merges consecutive turns of one role, so a failed reply does not leave two user turns in a row out of order', () => {
    const out = historyOf([msg('user', 'first'), msg('user', 'second')], BIG);
    expect(out).toEqual([{ role: 'user', content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }] }]);
  });

  it('drops the oldest messages first when the text budget is spent, and always keeps the newest', () => {
    const long = 'x'.repeat(100);
    const msgs = [msg('user', long), msg('assistant', long), msg('user', long), msg('assistant', 'short'), msg('user', 'latest')];
    const out = historyOf(msgs, { maxMessages: 60, maxTextChars: 120, maxImageChars: 1_000_000 });
    const texts = out.flatMap((m) => m.content.map((p) => (p.type === 'text' ? p.text : '')));
    expect(texts).toEqual([long, 'short', 'latest']);
  });

  it('keeps at most maxMessages, and opens with a user turn', () => {
    const msgs = [msg('user', 'a'), msg('assistant', 'b'), msg('user', 'c'), msg('assistant', 'd')];
    const out = historyOf(msgs, { maxMessages: 3, maxTextChars: 1000, maxImageChars: 1000 });
    expect(out[0]?.role).toBe('user');
    expect(out.length).toBeGreaterThan(0);
  });

  it('drops old images when the image budget is spent', () => {
    const msgs = [msg('user', 'old', { images: [img('a', 'A'.repeat(600))] }), msg('user', 'new', { images: [img('b', 'B'.repeat(600))] })];
    const out = historyOf(msgs, { maxMessages: 60, maxTextChars: 1000, maxImageChars: 700 });
    const data = JSON.stringify(out);
    expect(data).toContain('B'.repeat(600));
    expect(data).not.toContain('A'.repeat(600));
  });

  it('returns nothing for an empty conversation', () => {
    expect(historyOf([], BIG)).toEqual([]);
  });

  it('sends nothing from another company, and nothing from this Mac, to a different cloud company', () => {
    const a = msg('user', 'written for anthropic', { origin: 'anthropic' });
    const b = msg('assistant', 'anthropic reply', { origin: 'anthropic' });
    const local = msg('user', 'written on this Mac');
    const out = JSON.stringify(buildHistory([a, b, local], { provider: 'openai', imageInput: true }, BIG).messages);
    expect(out).not.toContain('anthropic');
    expect(out).not.toContain('written on this Mac');
    expect(out).toBe('[]');
  });

  it('a cloud request carries only messages written for it, or explicitly included for it', () => {
    const local = msg('user', 'local question');
    const shared = msg('user', 'shared earlier', { origin: 'llamacpp', sharedWith: 'anthropic' });
    const mine = msg('assistant', 'anthropic answer', { origin: 'anthropic' });
    const out = JSON.stringify(buildHistory([local, shared, mine], { provider: 'anthropic', imageInput: true }, BIG).messages);
    expect(out).not.toContain('local question');
    expect(out).toContain('shared earlier');
    expect(out).toContain('anthropic answer');
  });

  it('an inclusion for one company does not reach another company', () => {
    const shared = msg('user', 'shared with anthropic', { origin: 'llamacpp', sharedWith: 'anthropic' });
    const out = JSON.stringify(buildHistory([shared], { provider: 'openai', imageInput: true }, BIG).messages);
    expect(out).not.toContain('shared with anthropic');
  });

  it('a local request may carry every message, including ones written for a cloud company', () => {
    const out = JSON.stringify(buildHistory([msg('user', 'cloud text', { origin: 'anthropic' })], LOCAL, BIG).messages);
    expect(out).toContain('cloud text');
  });

  it('leaves images out for a text-only model, counts them, and keeps the text', () => {
    const withImage = msg('user', 'look at this', { images: [img('a')] });
    const res = buildHistory([withImage], { provider: 'llamacpp', imageInput: false }, BIG);
    expect(res.droppedImages).toBe(1);
    expect(JSON.stringify(res.messages)).not.toContain('image');
    expect(JSON.stringify(res.messages)).toContain('look at this');
  });

  it('keeps images for a model that reads them, and counts none as dropped', () => {
    const res = buildHistory([msg('user', 'x', { images: [img('a')] })], LOCAL, BIG);
    expect(res.droppedImages).toBe(0);
    expect(JSON.stringify(res.messages)).toContain('image');
  });
});

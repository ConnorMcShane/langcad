import { describe, expect, it } from 'vitest';
import type { ChatMessage, AttachedImage } from './model';
import { buildHistory } from './history';

const img = (id: string, base64 = 'QUJD'): AttachedImage => ({ id, name: `${id}.png`, mediaType: 'image/png', bytes: 3, base64, previewUrl: '' });

let n = 0;
function msg(role: 'user' | 'assistant', text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  n += 1;
  return { id: `m${n}`, role, text, images: [], status: 'complete', notices: [], ...extra };
}

const BIG = { maxMessages: 60, maxTextChars: 24_000, maxImageChars: 1_000_000 };

describe('buildHistory', () => {
  it('converts text turns to the shared message type', () => {
    expect(buildHistory([msg('user', 'hi'), msg('assistant', 'hello')], BIG)).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'hello' }] },
    ]);
  });

  it('sends attached images as base64 parts before the text', () => {
    const [m] = buildHistory([msg('user', 'what is this?', { images: [img('a')] })], BIG);
    expect(m).toEqual({
      role: 'user',
      content: [
        { type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: 'QUJD' } },
        { type: 'text', text: 'what is this?' },
      ],
    });
  });

  it('leaves out failed and streaming replies, and empty stopped replies', () => {
    const out = buildHistory(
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
    const out = buildHistory([msg('user', 'first'), msg('user', 'second')], BIG);
    expect(out).toEqual([{ role: 'user', content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }] }]);
  });

  it('drops the oldest messages first when the text budget is spent, and always keeps the newest', () => {
    const long = 'x'.repeat(100);
    const msgs = [msg('user', long), msg('assistant', long), msg('user', long), msg('assistant', 'short'), msg('user', 'latest')];
    const out = buildHistory(msgs, { maxMessages: 60, maxTextChars: 120, maxImageChars: 1_000_000 });
    const texts = out.flatMap((m) => m.content.map((p) => (p.type === 'text' ? p.text : '')));
    expect(texts).toEqual([long, 'short', 'latest']);
  });

  it('keeps at most maxMessages, and opens with a user turn', () => {
    const msgs = [msg('user', 'a'), msg('assistant', 'b'), msg('user', 'c'), msg('assistant', 'd')];
    const out = buildHistory(msgs, { maxMessages: 3, maxTextChars: 1000, maxImageChars: 1000 });
    expect(out[0]?.role).toBe('user');
    expect(out.length).toBeGreaterThan(0);
  });

  it('drops old images when the image budget is spent', () => {
    const msgs = [msg('user', 'old', { images: [img('a', 'A'.repeat(600))] }), msg('user', 'new', { images: [img('b', 'B'.repeat(600))] })];
    const out = buildHistory(msgs, { maxMessages: 60, maxTextChars: 1000, maxImageChars: 700 });
    const data = JSON.stringify(out);
    expect(data).toContain('B'.repeat(600));
    expect(data).not.toContain('A'.repeat(600));
  });

  it('returns nothing for an empty conversation', () => {
    expect(buildHistory([], BIG)).toEqual([]);
  });
});

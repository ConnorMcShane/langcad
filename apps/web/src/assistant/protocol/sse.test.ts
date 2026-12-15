import { describe, expect, it } from 'vitest';
import { SseParser, type SseMessage } from './sse';

// Feeds the text in pieces of the given size and collects every message.
function run(text: string, size: number): SseMessage[] {
  const parser = new SseParser();
  const out: SseMessage[] = [];
  for (let i = 0; i < text.length; i += size) out.push(...parser.push(text.slice(i, i + size)));
  return out;
}

const SAMPLE = 'event: text_delta\ndata: {"type":"text_delta","index":0,"text":"hi"}\n\nevent: end\ndata: {"requestId":"abc12345","status":"ok","events":2}\n\n';

describe('SseParser', () => {
  it('parses named events and keeps the data line intact', () => {
    expect(run(SAMPLE, SAMPLE.length)).toEqual([
      { event: 'text_delta', data: '{"type":"text_delta","index":0,"text":"hi"}' },
      { event: 'end', data: '{"requestId":"abc12345","status":"ok","events":2}' },
    ]);
  });

  it('gives the same result however the bytes are split, including one byte at a time', () => {
    const whole = run(SAMPLE, SAMPLE.length);
    for (let size = 1; size <= 9; size++) expect(run(SAMPLE, size)).toEqual(whole);
  });

  it('accepts CRLF, CR and LF line endings, including a CRLF split across pieces', () => {
    const crlf = 'event: a\r\ndata: 1\r\n\r\nevent: b\r\ndata: 2\r\n\r\n';
    const cr = 'event: a\rdata: 1\r\revent: b\rdata: 2\r\r';
    const lf = 'event: a\ndata: 1\n\nevent: b\ndata: 2\n\n';
    const expected = [
      { event: 'a', data: '1' },
      { event: 'b', data: '2' },
    ];
    for (const text of [crlf, cr, lf]) {
      for (let size = 1; size <= 5; size++) expect(run(text, size)).toEqual(expected);
    }
  });

  it('joins several data lines with a newline and ignores comments and unknown fields', () => {
    const text = ': keep-alive\nid: 7\nretry: 1000\nevent: notice\ndata: first\ndata: second\n\n';
    expect(run(text, 4)).toEqual([{ event: 'notice', data: 'first\nsecond' }]);
  });

  it('uses "message" when no event name is given, and strips one optional space after the colon', () => {
    expect(run('data:plain\n\ndata:  two spaces\n\n', 3)).toEqual([
      { event: 'message', data: 'plain' },
      { event: 'message', data: ' two spaces' },
    ]);
  });

  it('does not emit an event that has no data, and resets the event name afterwards', () => {
    expect(run('event: ghost\n\ndata: x\n\n', 2)).toEqual([{ event: 'message', data: 'x' }]);
  });

  it('discards an event that never reaches its blank-line terminator', () => {
    expect(run('event: end\ndata: {"requestId":"x"}\n', 5)).toEqual([]);
  });

  it('keeps multi-byte text intact when the decoder splits it', () => {
    const parser = new SseParser();
    const text = 'event: text_delta\ndata: {"text":"café → 😀"}\n\n';
    const out: SseMessage[] = [];
    for (const ch of text) out.push(...parser.push(ch));
    expect(out).toEqual([{ event: 'text_delta', data: '{"text":"café → 😀"}' }]);
  });

  it('removes a byte order mark at the start of the stream', () => {
    expect(run('﻿event: a\ndata: 1\n\n', 4)).toEqual([{ event: 'a', data: '1' }]);
  });
});

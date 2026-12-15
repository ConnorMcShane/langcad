import { describe, expect, it } from 'vitest';
import { parseTurnFrame, ProtocolError } from './events';

const msg = (event: string, data: unknown) => ({ event, data: typeof data === 'string' ? data : JSON.stringify(data) });

describe('parseTurnFrame', () => {
  it('maps each known stream event to its frame', () => {
    expect(parseTurnFrame(msg('start', { type: 'start', model: 'gemma-4-e4b' }))).toEqual({ type: 'start', model: 'gemma-4-e4b' });
    expect(parseTurnFrame(msg('text_delta', { type: 'text_delta', index: 0, text: 'Hi' }))).toEqual({ type: 'text_delta', index: 0, text: 'Hi' });
    expect(parseTurnFrame(msg('finish', { type: 'finish', reason: 'stop' }))).toEqual({ type: 'finish', reason: 'stop', rawReason: undefined });
    expect(parseTurnFrame(msg('notice', { type: 'notice', code: 'ignored_field', message: 'x' }))).toEqual({
      type: 'notice',
      code: 'ignored_field',
      message: 'x',
    });
  });

  it('maps a flat error payload', () => {
    const frame = parseTurnFrame(msg('error', { type: 'error', error: { code: 'rate_limited', message: 'slow down', retryable: true, status: 429 } }));
    expect(frame).toEqual({ type: 'error', error: { code: 'rate_limited', message: 'slow down', retryable: true, status: 429 } });
  });

  it('maps the closing end event', () => {
    expect(parseTurnFrame(msg('end', { requestId: 'abc12345', status: 'cancelled', events: 3 }))).toEqual({
      type: 'end',
      requestId: 'abc12345',
      status: 'cancelled',
      events: 3,
    });
  });

  it('ignores event names it does not know, without throwing', () => {
    expect(parseTurnFrame(msg('future_event', { anything: true }))).toBeUndefined();
    expect(parseTurnFrame(msg('future_event', 'not even json'))).toBeUndefined();
  });

  it('throws ProtocolError for malformed known events', () => {
    const bad: Array<[string, unknown]> = [
      ['text_delta', { type: 'text_delta', index: 0 }],
      ['text_delta', { type: 'text_delta', index: '0', text: 'x' }],
      ['text_delta', { type: 'finish', index: 0, text: 'x' }],
      ['finish', { type: 'finish', reason: 'explode' }],
      ['error', { type: 'error', error: { code: 'x', message: 'y' } }],
      ['error', { type: 'error' }],
      ['notice', { type: 'notice', code: 1, message: 'x' }],
      ['end', { requestId: 'abc12345', status: 'ok' }],
      ['start', '{broken'],
      ['start', ['array']],
    ];
    for (const [event, data] of bad) {
      expect(() => parseTurnFrame(msg(event, data)), `${event} ${JSON.stringify(data)}`).toThrow(ProtocolError);
    }
  });

  it('keeps tool-call events typed, so the page can report them instead of acting on them', () => {
    expect(parseTurnFrame(msg('tool_call_start', { type: 'tool_call_start', index: 1, callId: 'c1', name: 'modify_parameter' }))).toEqual({
      type: 'tool_call_start',
      index: 1,
      callId: 'c1',
      name: 'modify_parameter',
    });
    expect(() => parseTurnFrame(msg('tool_call_end', { type: 'tool_call_end', index: 1, callId: 'c1' }))).toThrow(ProtocolError);
  });
});

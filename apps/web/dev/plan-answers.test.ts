import { describe, expect, it } from 'vitest';
import { fromThisPage, readAnswer } from './plan-answers';

describe('answers from the plan page', () => {
  it('takes a choice, words or both, and nothing else', () => {
    expect(readAnswer('{"id":"D1","choice":" A ","other":1}', 'now')).toEqual({ id: 'D1', choice: 'A', at: 'now' });
    expect(readAnswer('{"id":"note","text":"hello"}', 'now')).toEqual({ id: 'note', text: 'hello', at: 'now' });
    for (const bad of ['', 'x', 'null', '{"id":"D1"}', '{"id":"D1","text":"  "}', '{"id":"../x","text":"a"}', `{"id":"D1","text":"${'a'.repeat(9000)}"}`]) expect(readAnswer(bad, 'now')).toBeUndefined();
  });
  it('is only for the page of this server', () => {
    const page = { host: 'localhost:5173', origin: 'http://localhost:5173', 'content-type': 'application/json' };
    expect(fromThisPage(page)).toBe(true);
    expect(fromThisPage({ ...page, origin: 'https://example.com' })).toBe(false);
    expect(fromThisPage({ ...page, origin: undefined })).toBe(false);
    expect(fromThisPage({ ...page, host: 'example.com', origin: 'http://example.com' })).toBe(false);
    expect(fromThisPage({ ...page, 'content-type': 'text/plain' })).toBe(false);
  });
});

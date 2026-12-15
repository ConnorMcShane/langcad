// Review item 11: the upstream error body is bounded while it is read, not after.
import { describe, expect, it } from 'vitest';
import { readErrorBody } from '../src/adapters/common.js';

describe('readErrorBody bounds the read (item 11)', () => {
  it('returns from an endless error body without buffering it all', async () => {
    let pulls = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        pulls += 1;
        c.enqueue(new TextEncoder().encode('x'.repeat(1024)));
      },
    });
    const res = new Response(endless, { status: 500 });
    const body = await readErrorBody(res, []);
    expect(body.message.length).toBeLessThanOrEqual(500);
    // 4 KiB budget at 1 KiB per chunk: a handful of pulls, not an unbounded read.
    expect(pulls).toBeLessThanOrEqual(8);
  });

  it('still reads a normal JSON error body in full', async () => {
    const res = new Response(JSON.stringify({ error: { type: 'rate_limit_error', message: 'slow down' } }), { status: 429 });
    const body = await readErrorBody(res, []);
    expect(body).toMatchObject({ type: 'rate_limit_error', message: 'slow down' });
  });
});

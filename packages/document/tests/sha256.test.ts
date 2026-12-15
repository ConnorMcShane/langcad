import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/core/sha256';

const reference = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('sha256', () => {
  it('matches the published test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('matches node:crypto on multi-block inputs, including multi-byte UTF-8', () => {
    const inputs = ['a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), 'héllo wörld ✓ 𝄞', '{"kind":"line","label":"lat:e1"}'];
    for (const s of inputs) expect(sha256Hex(s)).toBe(reference(s));
  });

  it('matches node:crypto on pseudo-random strings', () => {
    let seed = 1;
    for (let i = 0; i < 50; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const s = String.fromCharCode(...Array.from({ length: seed % 300 }, (_, j) => 32 + ((seed + j * 31) % 90)));
      expect(sha256Hex(s)).toBe(reference(s));
    }
  });
});

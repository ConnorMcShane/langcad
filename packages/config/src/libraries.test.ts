import { describe, expect, it } from 'vitest';
import { libraryUrl } from './libraries';

const OWN = 'http://app.test/assets/occt-1.wasm';
const answer = (value: unknown, ok = true) => async () => ({ ok, json: async () => value });

describe('libraryUrl', () => {
  it('takes the file that engines.json names, beside the app or elsewhere', async () => {
    expect(await libraryUrl('geometry', OWN, 'http://app.test/cad/', answer({ geometry: 'my.wasm' }))).toBe('http://app.test/cad/my.wasm');
    expect(await libraryUrl('geometry', OWN, 'http://app.test/', answer({ geometry: 'http://localhost:9000/my.wasm' }))).toBe('http://localhost:9000/my.wasm');
  });

  it('keeps the one that came with the app when nothing is named, or the file is not there', async () => {
    for (const get of [answer({ geometry: '', sketches: 'x.wasm' }), answer(null), answer({ geometry: 5 }), answer({ geometry: 'my.wasm' }, false), async () => Promise.reject(new Error('offline')), async () => ({ ok: true, json: async () => Promise.reject(new Error('a page')) })])
      expect(await libraryUrl('geometry', OWN, 'http://app.test/', get)).toBe(OWN);
  });
});

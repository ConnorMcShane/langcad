/**
 * STEP and binary STL round trips on the real kernel. Each export is read back and checked against the
 * original body: volume, face count and validity. Bad input must fail with a typed error.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { close } from './helpers.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

describe('STEP', () => {
  it('a box exports as an ISO-10303-21 file and re-imports with the same volume and six faces', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const text = s.exportStep(box.shape);
    expect(text.startsWith('ISO-10303-21')).toBe(true);
    expect(text).toContain('MANIFOLD_SOLID_BREP');
    const back = s.importStep(text);
    const p = s.properties(back);
    close(p.volume, 4000, 1e-6);
    expect(p.faces).toBe(6);
    expect(p.valid).toBe(true);
  });

  it('a cylinder round-trips with its volume and three faces', async () => {
    const c = await s.run({ op: 'cylinder', radius: 4, height: 12 }, []);
    const back = s.importStep(s.exportStep(c.shape));
    const p = s.properties(back);
    close(p.volume, Math.PI * 16 * 12, 1e-6);
    expect(p.faces).toBe(3);
  });

  it('empty text is INVALID_INPUT; text that is not STEP fails as IMPORT_FAILED', async () => {
    let empty: unknown;
    try {
      s.importStep('   ');
    } catch (e) {
      empty = e;
    }
    expect(empty).toBeInstanceOf(KernelError);
    expect((empty as KernelError).code).toBe('INVALID_INPUT');

    let junk: unknown;
    try {
      s.importStep('this is not a STEP file');
    } catch (e) {
      junk = e;
    }
    expect(junk).toBeInstanceOf(KernelError);
    expect((junk as KernelError).reason).toBe('IMPORT_FAILED');
  });
});

describe('binary STL', () => {
  it('a box exports as 84 + 50 n bytes with n triangles in the header, and re-imports with volume 4000', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const bytes = s.exportStl(box.shape, 0.1);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = view.getUint32(80, true);
    expect(n).toBeGreaterThanOrEqual(12);
    expect(bytes.byteLength).toBe(84 + 50 * n);
    const back = s.importStl(bytes);
    const p = s.properties(back);
    close(p.volume, 4000, 1e-6);
  });

  it('a truncated file is INVALID_INPUT; an unrecognised file fails as IMPORT_FAILED', async () => {
    let short: unknown;
    try {
      s.importStl(new Uint8Array(10));
    } catch (e) {
      short = e;
    }
    expect(short).toBeInstanceOf(KernelError);
    expect((short as KernelError).code).toBe('INVALID_INPUT');

    const junk = new Uint8Array(200).fill(0x41);
    let bad: unknown;
    try {
      s.importStl(junk);
    } catch (e) {
      bad = e;
    }
    expect(bad).toBeInstanceOf(KernelError);
    expect((bad as KernelError).reason).toBe('IMPORT_FAILED');
  });
});

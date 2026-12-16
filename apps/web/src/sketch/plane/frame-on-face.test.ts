import { describe, expect, it } from 'vitest';
import { frameOnFace } from './frame';

const cross = (a: readonly number[], b: readonly number[]): number[] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];

describe('frameOnFace', () => {
  it('takes the document frame and makes y the normal times x, so x cross y is the outward normal', () => {
    const f = frameOnFace('k1', 'Face', { origin: [1, 2, 3], xDir: [1, 0, 0], normal: [0, 0, 1] });
    expect(f.id).toBe('face:k1');
    expect(f.origin).toEqual([1, 2, 3]);
    expect(f.x).toEqual([1, 0, 0]);
    expect(f.y).toEqual([0, 1, 0]);
    expect(f.normal).toEqual([0, 0, 1]);
  });

  it('keeps x cross y equal to a downward normal', () => {
    const f = frameOnFace('k2', 'Face', { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, -1] });
    expect(f.y).toEqual([0, -1, 0]);
    expect(cross(f.x, f.y)).toEqual([0, 0, -1]);
  });

  it('keeps x cross y equal to the normal for an oblique face', () => {
    const n = [0.6, 0, 0.8];
    const x = [0, 1, 0];
    const f = frameOnFace('k3', 'Face', { origin: [0, 0, 0], xDir: x as [number, number, number], normal: n as [number, number, number] });
    const c = cross(f.x, f.y);
    for (let i = 0; i < 3; i++) expect(c[i]).toBeCloseTo(n[i]!, 12);
  });
});

// P7-02: the helix points the view draws follow the kernel's helix. Hand values for a Z axis, radius 10, pitch 4, three turns:
// the start is (10, 0, 0), the top is (10, 0, 12), and a quarter turn is 1 mm up, on +Y for a right hand and on -Y for a left.
import { describe, expect, it } from 'vitest';
import { helixPoints, type HelixSpec } from '../src/index';

const RIGHT: HelixSpec = { origin: [0, 0, 0], axis: [0, 0, 1], pitch: 4, turns: 3, radius: 10, hand: 'right' };

describe('P7-02 helix points for the view', () => {
  it('starts at origin + radius * X for a Z axis, and ends at the top of the helix', () => {
    const pts = helixPoints(RIGHT);
    expect(pts[0]![0]).toBeCloseTo(10, 9);
    expect(pts[0]![1]).toBeCloseTo(0, 9);
    expect(pts[0]![2]).toBeCloseTo(0, 9);
    const top = pts[pts.length - 1]!;
    expect(top[0]).toBeCloseTo(10, 9);
    expect(top[1]).toBeCloseTo(0, 9);
    expect(top[2]).toBeCloseTo(12, 9);
  });

  it('a quarter turn of a right hand is 1 mm up, on +Y; a left hand is on -Y', () => {
    // 144 samples for three turns, 48 a turn: sample 12 is a quarter turn, at height 12 / 12 = 1 mm.
    const right = helixPoints(RIGHT)[12]!;
    expect(right[0]).toBeCloseTo(0, 9);
    expect(right[1]).toBeCloseTo(10, 9);
    expect(right[2]).toBeCloseTo(1, 9);
    const left = helixPoints({ ...RIGHT, hand: 'left' })[12]!;
    expect(left[0]).toBeCloseTo(0, 9);
    expect(left[1]).toBeCloseTo(-10, 9);
    expect(left[2]).toBeCloseTo(1, 9);
  });

  it('a conical helix ends at its end radius', () => {
    const pts = helixPoints({ ...RIGHT, endRadius: 5 });
    const top = pts[pts.length - 1]!;
    expect(top[0]).toBeCloseTo(5, 9);
    expect(top[2]).toBeCloseTo(12, 9);
  });

  it('a helix about the X axis starts at origin + radius * (0, 0, 1), as the kernel does', () => {
    const pts = helixPoints({ origin: [0, 0, 0], axis: [1, 0, 0], pitch: 4, turns: 1, radius: 10, hand: 'right' });
    expect(pts[0]![0]).toBeCloseTo(0, 9);
    expect(pts[0]![1]).toBeCloseTo(0, 9);
    expect(pts[0]![2]).toBeCloseTo(10, 9);
  });
});

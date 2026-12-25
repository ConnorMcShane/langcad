// Regions of the planar arrangement (P0-27 review, bug 6). Two rectangles that share an edge give
// two regions and no OVERLAP. Overlapping circles give their three regions. A split portion is
// identified by the piece id `entity.index`, and a whole entity by its id.

import { describe, expect, it } from 'vitest';
import { detectProfiles, pieceId, type SolvedCurve } from '../src/sketch/profiles';

const line = (id: string, x1: number, y1: number, x2: number, y2: number): SolvedCurve => ({
  id,
  shape: { kind: 'line', a: { x: x1, y: y1 }, b: { x: x2, y: y2 } },
});
const circle = (id: string, x: number, y: number, r: number): SolvedCurve => ({
  id,
  shape: { kind: 'arc', center: { x, y }, radius: r, startAngle: 0, sweep: Math.PI * 2 },
});
function rect(p: string, x0: number, y0: number, x1: number, y1: number): SolvedCurve[] {
  return [line(`${p}1`, x0, y0, x1, y0), line(`${p}2`, x1, y0, x1, y1), line(`${p}3`, x1, y1, x0, y1), line(`${p}4`, x0, y1, x0, y0)];
}

describe('arrangement: shared edges', () => {
  it('two rectangles sharing an edge are two regions, with no OVERLAP and no other issue', () => {
    const { regions, issues } = detectProfiles([...rect('a', 0, 0, 20, 20), ...rect('b', 20, 0, 40, 20)]);
    expect(issues).toEqual([]);
    expect(regions).toHaveLength(2);
    expect(regions.every((r) => r.holes.length === 0 && !r.ambiguous)).toBe(true);
    expect(regions.map((r) => Math.round(r.area))).toEqual([400, 400]);
  });

  it('each shared-edge region names its own piece of the shared segment', () => {
    const { regions } = detectProfiles([...rect('a', 0, 0, 20, 20), ...rect('b', 20, 0, 40, 20)]);
    const keys = regions.map((r) => r.outer.entities.join(','));
    // The shared segment is a2 for one square and b4 for the other: never a mix-up of the two.
    const withA = keys.find((k) => k.includes('a2'))!;
    const withB = keys.find((k) => k.includes('b4'))!;
    expect(withA).toBeDefined();
    expect(withB).toBeDefined();
    expect(withA.includes('b4')).toBe(false);
    expect(withB.includes('a2')).toBe(false);
  });

  it('the same two rectangles sharing an edge give the same keys when they are redrawn', () => {
    const a = detectProfiles([...rect('a', 0, 0, 20, 20), ...rect('b', 20, 0, 40, 20)]).regions.map((r) => r.key);
    const b = detectProfiles([...rect('a', 0, 0, 30, 20), ...rect('b', 30, 0, 60, 20)]).regions.map((r) => r.key);
    expect(a).toEqual(b);
  });
});

describe('arrangement: crossing circles', () => {
  const r = 5;
  const d = 6;
  // Lens: 2r^2 acos(d/2r) - (d/2) sqrt(4r^2 - d^2). The crescents are the disks minus the lens.
  const lens = 2 * r * r * Math.acos(d / (2 * r)) - (d / 2) * Math.sqrt(4 * r * r - d * d);
  const disk = Math.PI * r * r;

  it('two overlapping circles give three regions: the lens and the two crescents', () => {
    const { regions, issues } = detectProfiles([circle('a', 0, 0, r), circle('b', d, 0, r)]);
    expect(issues.map((i) => i.code)).toContain('SELF_INTERSECTING');
    expect(issues.map((i) => i.code)).not.toContain('OVERLAP');
    expect(regions).toHaveLength(3);
    const areas = regions.map((x) => x.area).sort((p, q) => p - q);
    expect(areas[0]).toBeCloseTo(lens, 2);
    expect(areas[1]).toBeCloseTo(disk - lens, 2);
    expect(areas[2]).toBeCloseTo(disk - lens, 2);
  });

  it('each of the three regions is selectable: every key is distinct and none is ambiguous', () => {
    const { regions } = detectProfiles([circle('a', 0, 0, r), circle('b', d, 0, r)]);
    expect(new Set(regions.map((x) => x.key)).size).toBe(3);
    expect(regions.some((x) => x.ambiguous)).toBe(false);
  });

  it('a split portion is named by piece id, and a whole entity by its own id', () => {
    const { regions } = detectProfiles([circle('a', 0, 0, r), circle('b', d, 0, r)]);
    const ids = regions.flatMap((x) => x.outer.entities);
    expect(ids.every((id) => /^[ab](\.\d+)?$/.test(id))).toBe(true);
    // Both circles are cut in two, so every piece is named with its index.
    expect(ids.filter((id) => id.startsWith('a')).every((id) => id.includes('.'))).toBe(true);
    expect(pieceId('a', 1)).toBe('a.1');
  });

  it('a whole circle that is one region still uses its entity id', () => {
    const { regions } = detectProfiles([circle('c', 0, 0, r)]);
    expect(regions).toHaveLength(1);
    expect(regions[0]!.outer.entities).toEqual(['c']);
  });

  it('a circle crossing a rectangle edge gives three regions: the rectangle without the half disk, and both halves of the disk', () => {
    const curves = [...rect('r', 0, 0, 40, 20), circle('c', 40, 10, 5)];
    const { regions } = detectProfiles(curves);
    // The half disk inside the rectangle and the half disk outside it are each a closed face.
    const halfDisk = (Math.PI * 25) / 2;
    expect(regions.map((x) => Math.round(x.area * 100) / 100).sort((p, q) => p - q)).toEqual([
      Math.round(halfDisk * 100) / 100,
      Math.round(halfDisk * 100) / 100,
      Math.round((800 - halfDisk) * 100) / 100,
    ]);
  });
});

describe('arrangement: same-direction coincidence is still an error', () => {
  it('two identical lines drawn the same way are an OVERLAP and bound nothing', () => {
    const { regions, issues } = detectProfiles([...rect('r', 0, 0, 10, 10), line('dup', 0, 0, 10, 0)]);
    expect(issues.map((i) => i.code)).toContain('OVERLAP');
    expect(issues.find((i) => i.code === 'OVERLAP')!.entities).toEqual(['dup', 'r1']);
    expect(regions).toEqual([]);
  });
});

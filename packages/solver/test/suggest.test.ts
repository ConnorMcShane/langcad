// Auto-constraint suggestions: detection within tolerance, rejection outside it, and purity (no input mutation,
// same output for the same input).

import { describe, expect, test } from 'vitest';
import { suggestConstraints } from '../src/suggest';
import type { ConstraintSuggestion, SketchInput, SuggestTolerances } from '../src/types';
import { arc, circle, line, pt, sketch } from './fixtures';

const TOL: SuggestTolerances = { distance: 0.05, angle: 0.01 };
const kinds = (s: readonly ConstraintSuggestion[]) => s.map((x) => x.kind);

describe('suggestions for a newly drawn line', () => {
  test('nearly horizontal line suggests horizontal', () => {
    const s = sketch([pt('A', 0, 0), pt('B', 10, 0.05), line('L', 'A', 'B')], []);
    const out = suggestConstraints(s, 'L', TOL);
    expect(kinds(out)).toContain('horizontal');
    const h = out.find((x) => x.kind === 'horizontal')!;
    expect(h.constraint).toEqual({ kind: 'horizontal', line: 'L' });
    expect(h.entityIds).toEqual(['L']);
    expect(h.error).toBeGreaterThan(0);
    expect(h.error).toBeLessThanOrEqual(TOL.angle);
  });

  test('a line 5 degrees off horizontal is not suggested as horizontal', () => {
    const s = sketch([pt('A', 0, 0), pt('B', 10, 0.87), line('L', 'A', 'B')], []);
    expect(kinds(suggestConstraints(s, 'L', TOL))).not.toContain('horizontal');
  });

  test('nearly vertical line suggests vertical', () => {
    const s = sketch([pt('A', 0, 0), pt('B', 0.04, 10), line('L', 'A', 'B')], []);
    expect(kinds(suggestConstraints(s, 'L', TOL))).toContain('vertical');
  });

  test('a line whose start is 0.02 mm from an existing point suggests coincident', () => {
    const s = sketch([pt('P', 10, 0), pt('A', 0, 0), pt('B', 10.02, 0.01), line('L', 'B', 'A')], []);
    const out = suggestConstraints(s, 'L', TOL);
    const co = out.find((x) => x.kind === 'coincident');
    expect(co).toBeDefined();
    expect(co!.constraint.kind).toBe('coincident');
  });

  test('a point 0.5 mm from any existing point does not suggest coincident', () => {
    const s = sketch([pt('P', 10, 0), pt('A', 0, 0), pt('B', 10.5, 8), line('L', 'B', 'A')], []);
    const out = suggestConstraints(s, 'L', TOL);
    expect(out.filter((x) => x.kind === 'coincident' && x.constraint.kind === 'coincident' && 'b' in x.constraint && (x.constraint.b as { entity: string }).entity === 'P')).toEqual([]);
  });

  test('nearly parallel to an existing line suggests parallel', () => {
    const s = sketch(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 10, 5.005), line('L2', 'C', 'D')],
      [],
    );
    const out = suggestConstraints(s, 'L2', TOL);
    expect(kinds(out)).toContain('parallel');
  });

  test('nearly perpendicular to an existing line suggests perpendicular', () => {
    const s = sketch(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 5, 5), pt('D', 5.005, -5), line('L2', 'C', 'D')],
      [],
    );
    expect(kinds(suggestConstraints(s, 'L2', TOL))).toContain('perpendicular');
  });

  test('lines of 10 mm and 10.02 mm suggest equal length', () => {
    const s = sketch(
      [pt('A', 0, 0), pt('B', 10, 0), line('L1', 'A', 'B'), pt('C', 0, 5), pt('D', 10.02, 5), line('L2', 'C', 'D')],
      [],
    );
    expect(kinds(suggestConstraints(s, 'L2', TOL))).toContain('equal');
  });
});

describe('suggestions for tangency', () => {
  test('a line starting on a circle and perpendicular to the radius there suggests tangent', () => {
    const s = sketch(
      [pt('C', 0, 0), circle('K', 'C', 5), pt('S', 5, 0), pt('E', 5, 8), line('L', 'S', 'E')],
      [],
    );
    const out = suggestConstraints(s, 'L', TOL);
    const t = out.find((x) => x.kind === 'tangent');
    expect(t).toBeDefined();
    expect(t!.constraint.kind).toBe('tangent');
  });

  test('equal radius of a new circle and an existing circle is suggested', () => {
    const s = sketch(
      [pt('C1', 0, 0), circle('K1', 'C1', 5), pt('C2', 30, 0), circle('K2', 'C2', 5.01)],
      [],
    );
    expect(kinds(suggestConstraints(s, 'K2', TOL))).toContain('equal');
  });

  test('an arc whose end points are tangent to a line at a shared point suggests tangent', () => {
    const s = sketch(
      [pt('C', 0, 0), pt('S', 0, 5), pt('E', -5, 0), arc('A', 'C', 'S', 'E'), pt('Q', 12, 5), line('L', 'S', 'Q')],
      [],
    );
    expect(kinds(suggestConstraints(s, 'L', TOL))).toContain('tangent');
  });
});

describe('purity', () => {
  const build = (): SketchInput =>
    sketch(
      [pt('P', 10, 0), pt('A', 0, 0), pt('B', 10.02, 8), line('L', 'B', 'A'), pt('C', 0, 5), pt('D', 10, 5.005), line('L2', 'C', 'D')],
      [],
    );

  test('the same input gives the same suggestions', () => {
    const a = suggestConstraints(build(), 'L2', TOL);
    const b = suggestConstraints(build(), 'L2', TOL);
    expect(b).toEqual(a);
  });

  test('the input sketch is not mutated', () => {
    const s = build();
    const before = JSON.stringify(s);
    suggestConstraints(s, 'L', TOL);
    suggestConstraints(s, 'L2', TOL);
    expect(JSON.stringify(s)).toBe(before);
  });

  test('suggestions are sorted by error, smallest first', () => {
    const out = suggestConstraints(build(), 'L2', TOL);
    for (let i = 1; i < out.length; i++) expect(out[i]!.error).toBeGreaterThanOrEqual(out[i - 1]!.error);
  });
});

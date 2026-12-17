import { describe, expect, it } from 'vitest';
import { hiddenByFit } from './overflow';

const order = ['line', 'circle', 'point', 'slot', 'construction', 'dimension', 'constraints'];
const widths = new Map(order.map((id) => [id, 100] as const));
const leave = ['slot', 'point', 'construction', 'line', 'circle'];

describe('hiddenByFit: which toolbar groups move into More', () => {
  it('hides nothing when every group fits', () => {
    expect([...hiddenByFit(order, widths, leave, 700, 50)]).toEqual([]);
  });

  it('moves the first leaving group, not the last, when only one more must go, so More is not needed for everything', () => {
    // 7 groups of 100 = 700; available 650 with room for More (50): slot leaves, 600 + 50 fits.
    expect([...hiddenByFit(order, widths, leave, 650, 50)]).toEqual(['slot']);
  });

  it('moves Point, Slot and Construction before Dimension or Constraints', () => {
    // 700 of groups in a row of 500 with room for More (50): slot leaves (650), point (550), construction (450 fits).
    expect([...hiddenByFit(order, widths, leave, 500, 50)].sort()).toEqual(['construction', 'point', 'slot']);
  });

  it('keeps Dimension and Constraints on the row while anything else can leave', () => {
    const hidden = hiddenByFit(order, widths, leave, 300, 50);
    expect(hidden.has('dimension')).toBe(false);
    expect(hidden.has('constraints')).toBe(false);
  });

  it('gives up after every leaving group: the row keeps what it cannot move', () => {
    const hidden = hiddenByFit(order, widths, leave, 10, 50);
    expect([...hidden].sort()).toEqual([...leave].filter((id) => order.includes(id)).sort());
  });
});

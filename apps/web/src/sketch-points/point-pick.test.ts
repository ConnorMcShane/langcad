import { describe, expect, it } from 'vitest';
import { createPointPickStore, isChosen, nearestPoint } from './point-pick';

describe('point pick', () => {
  it('takes the nearest point within the radius, and nothing beyond it', () => {
    const c = [
      { ref: { sketchId: 's', pointId: 'a' }, x: 10, y: 10 },
      { ref: { sketchId: 's', pointId: 'b' }, x: 30, y: 10 },
    ];
    expect(nearestPoint(c, 14, 11, 10)?.pointId).toBe('a');
    expect(nearestPoint(c, 18, 20, 10)).toBeNull();
  });

  it('knows which points are chosen', () => {
    const store = createPointPickStore();
    store.getState().setPick({ active: true, chosen: [{ sketchId: 's', pointId: 'a' }] });
    expect(isChosen(store.getState().pick.chosen, { sketchId: 's', pointId: 'a' })).toBe(true);
    expect(isChosen(store.getState().pick.chosen, { sketchId: 's', pointId: 'b' })).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { PrintMarksView, type PrintMark } from './print-marks-view';

const walls = (n: number): PrintMark[] => Array.from({ length: n }, (_, i) => ({ kind: 'wall', at: [i, 0, 0] }));

describe('the marks of the print check', () => {
  it('are those of the last check, also when it finds fewer or more than the one before', () => {
    const view = new PrintMarksView();
    for (const n of [5, 2, 7, 0, 3]) {
      view.setMarks(walls(n));
      expect(view.count()).toEqual({ wall: n, hole: 0, overhang: 0 });
    }
    view.dispose();
  });
});

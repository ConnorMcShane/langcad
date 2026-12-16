import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource, type SketchEntity } from '../model/types';

const frame = frameFromReferencePlane('plane-xy');
const input = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({
  cursor: { x, y },
  tolerance: 0.5,
  suppress: false,
  hit: null,
  additive: false,
  ...extra,
});
const ch = (c: string) => ({ key: 'char' as const, ch: c, shift: false });

const P = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const L = (id: string, a: string, b: string): SketchEntity => ({ id, kind: 'line', start: a, end: b });

/** Horizontal h from (-30,0) to (30,0), and vertical v from (0,-5) to (0,5) that h crosses at the origin. */
const CROSS: SketchEntity[] = [
  P('h1', -30, 0), P('h2', 30, 0), L('h', 'h1', 'h2'),
  P('v1', 0, -5), P('v2', 0, 5), L('v', 'v1', 'v2'),
];

/** Three short vertical lines at x = -20, -10 and 10, spanning y -5..5, and nothing else. */
const SHORT: SketchEntity[] = [
  P('a1', -20, -5), P('a2', -20, 5), L('a', 'a1', 'a2'),
  P('b1', -10, -5), P('b2', -10, 5), L('b', 'b1', 'b2'),
  P('c1', 10, -5), P('c2', 10, 5), L('c', 'c1', 'c2'),
];

function setup(entities: SketchEntity[]) {
  const host = new MemorySketchHost(frame, { entities });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  session.key(ch('e'));
  return { host, session };
}

describe('trim preview: only the piece that will go is drawn', () => {
  it('hovering over a line, the preview is the removed piece with its end points, and no whole line is lit', () => {
    const { session } = setup(CROSS);
    // On v above its crossing with h: the piece from the crossing at y=0 to the end at y=5 is the one that goes.
    session.pointerMove(input(0, 3, { hit: 'v' }));
    const view = session.view();
    expect(view.preview.highlights ?? []).toHaveLength(0);
    expect(view.preview.curves).toHaveLength(0);
    expect(view.preview.removals).toHaveLength(1);
    const piece = view.preview.removals![0]!;
    expect(piece.kind).toBe('line');
    if (piece.kind !== 'line') return;
    const ys = [piece.a.y, piece.b.y].sort((p, q) => p - q);
    expect(ys[0]).toBeCloseTo(0);
    expect(ys[1]).toBeCloseTo(5);
    expect(piece.a.x).toBeCloseTo(0);
    expect(piece.b.x).toBeCloseTo(0);
  });

  it('the snap mark is not shown over the sketch while Trim is active', () => {
    const { session } = setup(CROSS);
    // Next to the end of h, where an endpoint or on-curve snap would otherwise be shown.
    session.pointerMove(input(29.8, 0.2, { hit: 'h' }));
    expect(session.view().snapLabel).toBe('');
  });
});

describe('trim drag across several curves', () => {
  it('one fast move from one side to the other removes every curve it crosses, in one commit', () => {
    // A sweep at y=3 crosses each short line once; the press is on the first, and one sample jumps to x=20.
    const { host, session } = setup(SHORT);
    session.pointerMove(input(-20, 3, { hit: 'a' }));
    session.pointerDown(input(-20, 3, { hit: 'a' }));
    session.pointerMove(input(20, 3, { hit: null }));
    session.pointerUp(input(20, 3, { hit: null }));
    const left = new Set(host.snapshot().entities.map((e) => e.id));
    expect(left.has('a')).toBe(false);
    expect(left.has('b')).toBe(false);
    expect(left.has('c')).toBe(false);
  });

  it('the same drag is one undo step', () => {
    const { host, session } = setup(SHORT);
    const before = JSON.stringify(host.snapshot().entities);
    session.pointerMove(input(-20, 3, { hit: 'a' }));
    session.pointerDown(input(-20, 3, { hit: 'a' }));
    session.pointerMove(input(20, 3, { hit: null }));
    session.pointerUp(input(20, 3, { hit: null }));
    expect(JSON.stringify(host.snapshot().entities)).not.toBe(before);
    host.undo?.();
    expect(JSON.stringify(host.snapshot().entities)).toBe(before);
  });
});

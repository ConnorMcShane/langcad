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
const ch = (c: string, shift = false) => ({ key: 'char' as const, ch: c, shift });

/** A line from (0,0) to (10,0), cut at x=3 and x=7 by two vertical lines, and a line crossing nothing. */
const ENTITIES: SketchEntity[] = [
  { id: 'p1', kind: 'point', x: 0, y: 0 },
  { id: 'p2', kind: 'point', x: 10, y: 0 },
  { id: 'l1', kind: 'line', start: 'p1', end: 'p2' },
  { id: 'p3', kind: 'point', x: 3, y: -5 },
  { id: 'p4', kind: 'point', x: 3, y: 5 },
  { id: 'l2', kind: 'line', start: 'p3', end: 'p4' },
  { id: 'p5', kind: 'point', x: 7, y: -5 },
  { id: 'p6', kind: 'point', x: 7, y: 5 },
  { id: 'l3', kind: 'line', start: 'p5', end: 'p6' },
  { id: 'p7', kind: 'point', x: 20, y: 20 },
  { id: 'p8', kind: 'point', x: 25, y: 20 },
  { id: 'lonely', kind: 'line', start: 'p7', end: 'p8' },
];

function setup() {
  const host = new MemorySketchHost(frame, { entities: ENTITIES });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  return { host, session };
}

/** A pointer that presses on entity `id` at (x, y), moves over `moves`, and releases. */
function drag(session: SketchSession, id: string, x: number, y: number, moves: { id: string; x: number; y: number }[] = []) {
  session.pointerMove(input(x, y, { hit: id }));
  session.pointerDown(input(x, y, { hit: id }));
  for (const m of moves) session.pointerMove(input(m.x, m.y, { hit: m.id }));
  session.pointerUp(input(moves.length ? moves[moves.length - 1]!.x : x, moves.length ? moves[moves.length - 1]!.y : y, { hit: null }));
}

/** The lines of the sketch, as their end coordinates, for checks. */
function lineSpans(host: MemorySketchHost): number[][] {
  const snap = host.snapshot();
  const pts = new Map(snap.entities.filter((e) => e.kind === 'point').map((e) => [e.id, e] as const));
  return snap.entities
    .filter((e) => e.kind === 'line')
    .map((e) => {
      if (e.kind !== 'line') return [];
      const a = pts.get(e.start)!;
      const b = pts.get(e.end)!;
      return [a.kind === 'point' ? a.x : NaN, b.kind === 'point' ? b.x : NaN];
    });
}

describe('trim in the session', () => {
  it('the E key selects Trim, and a click removes the piece under the pointer', () => {
    const { host, session } = setup();
    session.key(ch('e'));
    expect(session.view().toolName).toBe('Trim');
    drag(session, 'l1', 1, 0);
    // The piece from 0 to 3 is gone; the pieces from 3 to 7 and from 7 to 10 remain.
    const spans = lineSpans(host);
    expect(spans.some((s) => Math.abs(s[0]! - 3) < 1e-6 && Math.abs(s[1]! - 7) < 1e-6)).toBe(true);
    expect(spans.some((s) => Math.abs(s[0]!) < 1e-6)).toBe(false);
  });

  it('a drag across several pieces is one action: one undo restores them all', async () => {
    const { host, session } = setup();
    session.key(ch('e'));
    const before = lineSpans(host);
    drag(session, 'l1', 1, 0, [
      { id: 'l1', x: 5, y: 0 },
      { id: 'l1', x: 9, y: 0 },
    ]);
    // The edit settles on a later turn; undo waits for it.
    await new Promise((r) => setTimeout(r, 0));
    expect(session.view().error).toBeNull();
    expect(lineSpans(host)).not.toEqual(before);
    expect(host.undo().ok).toBe(true);
    expect(lineSpans(host)).toEqual(before);
  });

  it('a line with no crossing goes whole', () => {
    const { host, session } = setup();
    session.key(ch('e'));
    drag(session, 'lonely', 22, 20);
    expect(host.snapshot().entities.some((e) => e.id === 'lonely')).toBe(false);
  });

  it('a press on nothing says so, and Escape leaves the tool', () => {
    const { session } = setup();
    session.key(ch('e'));
    session.pointerDown(input(50, 50, { hit: null }));
    session.pointerUp(input(50, 50, { hit: null }));
    expect(session.view().error).toMatch(/Point at a line, arc or circle/);
    session.key({ key: 'Escape' });
    expect(session.view().toolName).not.toBe('Trim');
  });

  it('a size that measured a cut end is dropped, and the user is told in one sentence', () => {
    const host = new MemorySketchHost(frame, {
      entities: ENTITIES,
      constraints: [{ id: 'd1', enabled: true, constraint: { kind: 'distance', a: { entity: 'l1', point: 'start' }, b: { entity: 'l1', point: 'end' }, value: { expr: '10 mm' } } }],
    });
    const session = new SketchSession(host, { ids: createIdSource(100) });
    session.key(ch('e'));
    drag(session, 'l1', 1, 0);
    expect(host.snapshot().constraints.some((c) => c.id === 'd1')).toBe(false);
    expect(session.view().notice).toMatch(/^Trim dropped the size distance 10 mm, because the geometry it measured changed\.$/);
  });
});


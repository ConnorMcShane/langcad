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

/** A line from (0,0) to (4,0) with nothing beyond its end, and one line that stands alone. */
const ENTITIES: SketchEntity[] = [
  { id: 'p1', kind: 'point', x: 0, y: 0 },
  { id: 'p2', kind: 'point', x: 10, y: 0 },
  { id: 'l1', kind: 'line', start: 'p1', end: 'p2' },
  { id: 'p7', kind: 'point', x: 20, y: 20 },
  { id: 'p8', kind: 'point', x: 25, y: 20 },
  { id: 'lonely', kind: 'line', start: 'p7', end: 'p8' },
];

function setup() {
  const host = new MemorySketchHost(frame, { entities: ENTITIES });
  const session = new SketchSession(host, { ids: createIdSource(100) });
  return { host, session };
}

/** The x coordinates of each line's ends. */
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

describe('extend in the session', () => {
  it('Shift+E selects Extend, and a click extends the nearest end to the next curve', async () => {
    const host = new MemorySketchHost(frame, {
      entities: [
        { id: 'p1', kind: 'point', x: 0, y: 0 },
        { id: 'p2', kind: 'point', x: 10, y: 0 },
        { id: 'a', kind: 'line', start: 'p1', end: 'p2' },
        { id: 'p3', kind: 'point', x: 14, y: -5 },
        { id: 'p4', kind: 'point', x: 14, y: 5 },
        { id: 'wall', kind: 'line', start: 'p3', end: 'p4' },
      ],
    });
    const session = new SketchSession(host, { ids: createIdSource(100) });
    session.key(ch('e', true));
    expect(session.view().toolName).toBe('Extend');
    session.pointerMove(input(9.5, 0, { hit: 'a' }));
    session.pointerDown(input(9.5, 0, { hit: 'a' }));
    session.pointerUp(input(9.5, 0, { hit: 'a' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(session.view().error).toBeNull();
    const spans = lineSpans(host);
    expect(spans.some((s) => Math.abs(s[0]!) < 1e-6 && Math.abs(s[1]! - 14) < 1e-6)).toBe(true);
  });

  it('with nothing beyond the end, the reason is shown and nothing changes', () => {
    const { host, session } = setup();
    session.key(ch('e', true));
    const before = lineSpans(host);
    session.pointerMove(input(22, 20, { hit: 'lonely' }));
    session.pointerDown(input(25, 20, { hit: 'lonely' }));
    session.pointerUp(input(25, 20, { hit: 'lonely' }));
    expect(session.view().error).toMatch(/Nothing lies beyond that end/);
    expect(lineSpans(host)).toEqual(before);
  });
});

import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { UNSOLVED } from '../host/sketch-host';
import { SketchSession, type PointerInput } from '../interaction/session';
import { createIdSource } from '../model/types';

const frame = frameFromReferencePlane('plane-xy');
const inp = (x: number, y: number): PointerInput => ({ cursor: { x, y }, tolerance: 0.5, suppress: false, hit: null, additive: false });
const click = (s: SketchSession, x: number, y: number) => {
  s.pointerMove(inp(x, y));
  s.pointerDown(inp(x, y));
  s.pointerUp(inp(x, y));
};

describe('session and ticket outcomes', () => {
  it('a rejected segment resets the line tool, so no stale chain is left', async () => {
    const host = new MemorySketchHost(frame, {}, { settle: 'manual' });
    const s = new SketchSession(host, { ids: createIdSource(1) });
    s.setMode('line');
    click(s, 0, 0);
    click(s, 20, 0);
    expect(s.view().stage).toBe('Next point');
    const [first] = host.pendingTicketIds();
    host.settle(first!, { status: 'rejected', error: 'Solver refused the segment.' });
    await Promise.resolve();
    await Promise.resolve();
    expect(s.view().error).toBe('Solver refused the segment.');
    expect(s.view().stage).toBe('Start point');
    expect(host.snapshot().entities).toHaveLength(0);
  });

  it('an accepted segment keeps the chain going', async () => {
    const host = new MemorySketchHost(frame, {}, { settle: 'manual' });
    const s = new SketchSession(host, { ids: createIdSource(1) });
    s.setMode('line');
    click(s, 0, 0);
    click(s, 20, 0);
    const [first] = host.pendingTicketIds();
    host.settle(first!, { status: 'accepted' });
    await Promise.resolve();
    expect(s.view().stage).toBe('Next point');
    expect(s.view().error).toBeNull();
  });

  it('stores a point-on-curve relation the pointer met, and reports nothing as not kept', () => {
    const host = new MemorySketchHost(frame, {
      entities: [
        { id: 'a', kind: 'point', x: 0, y: 0 },
        { id: 'b', kind: 'point', x: 100, y: 0 },
        { id: 'l1', kind: 'line', start: 'a', end: 'b' },
      ],
    });
    const s = new SketchSession(host, { ids: createIdSource(1) });
    s.setMode('point');
    s.pointerMove(inp(30, 0.1));
    expect(s.view().snap.kind).toBe('onCurve');
    expect(s.view().snapRelations).toBe('On curve');
    s.pointerDown(inp(30, 0.1));
    expect(s.view().notice ?? '').not.toContain('Not kept');
    expect(host.snapshot().constraints.some((c) => c.constraint.kind === 'pointOnCurve')).toBe(true);
  });

  it('names a solver that has not converged, distinct from a conflict', () => {
    const host = new MemorySketchHost(frame, {});
    host.setFixtureStates({ ...UNSOLVED, status: 'notConverged' });
    const s = new SketchSession(host, { ids: createIdSource(1) });
    expect(s.view().status).toBe('Solver has not converged');
  });
});

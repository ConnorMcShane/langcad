/**
 * ADR-008: sketch edits are optimistic. A mutation validates at once, returns a
 * ticket and updates the snapshot. The ticket settles once, as accepted or
 * rejected; a rejection rolls the snapshot back.
 */
import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { UNSOLVED, type SketchHost } from '../host/sketch-host';
import type { SketchBatch, SketchEntity } from '../model/types';

const frame = frameFromReferencePlane('plane-xy');
const pt = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });
const batch = (entities: SketchEntity[]): SketchBatch => ({ entities, constraints: [], deferred: [] });

function manual(initial: SketchEntity[] = []) {
  return new MemorySketchHost(frame, { entities: initial }, { settle: 'manual' });
}

describe('optimistic tickets', () => {
  it('returns a ticket and shows the change at once', () => {
    const host = manual();
    const r = host.addEntities(batch([pt('a', 0, 0)]));
    expect(r.ok).toBe(true);
    expect(host.snapshot().entities.map((e) => e.id)).toEqual(['a']);
    expect(host.snapshot().pending).toBe(1);
  });

  it('reports a synchronous validation error without a ticket', () => {
    const host = manual([pt('a', 0, 0)]);
    const r = host.addEntities(batch([pt('a', 1, 1)]));
    expect(r.ok).toBe(false);
    expect(host.snapshot().pending).toBe(0);
  });

  it('settles accepted when the host confirms, and keeps the change', async () => {
    const host = manual();
    const r = host.addEntities(batch([pt('a', 0, 0)]));
    if (!r.ok) throw new Error(r.error);
    host.settle(r.ticket.id, { status: 'accepted' });
    expect(await r.ticket.settled).toEqual({ status: 'accepted' });
    expect(host.snapshot().entities).toHaveLength(1);
    expect(host.snapshot().pending).toBe(0);
  });

  it('a late rejection rolls the snapshot back and says why', async () => {
    const host = manual();
    const r = host.addEntities(batch([pt('a', 0, 0)]));
    if (!r.ok) throw new Error(r.error);
    host.settle(r.ticket.id, { status: 'rejected', error: 'Solver refused the sketch.' });
    expect(await r.ticket.settled).toEqual({ status: 'rejected', error: 'Solver refused the sketch.' });
    expect(host.snapshot().entities).toHaveLength(0);
  });

  it('rejecting an earlier ticket re-checks later ones against the rolled-back state', async () => {
    const host = manual();
    const first = host.addEntities(batch([pt('a', 0, 0), pt('b', 1, 0)]));
    const second = host.addEntities(batch([{ id: 'l', kind: 'line', start: 'a', end: 'b' }]));
    if (!first.ok || !second.ok) throw new Error('setup');
    host.settle(first.ticket.id, { status: 'rejected', error: 'no' });
    expect(await first.ticket.settled).toMatchObject({ status: 'rejected' });
    const outcome = await second.ticket.settled;
    expect(outcome.status).toBe('rejected');
    expect(host.snapshot().entities).toHaveLength(0);
  });

  it('tickets settle only once', async () => {
    const host = manual();
    const r = host.addEntities(batch([pt('a', 0, 0)]));
    if (!r.ok) throw new Error(r.error);
    host.settle(r.ticket.id, { status: 'accepted' });
    expect(() => host.settle(r.ticket.id, { status: 'rejected', error: 'late' })).toThrow();
    expect(await r.ticket.settled).toEqual({ status: 'accepted' });
  });
});

describe('drag frames', () => {
  it('moves the point transiently without a ticket, and dragEnd makes one ticket', async () => {
    const host = manual([pt('a', 0, 0)]);
    expect(host.dragBegin('a').ok).toBe(true);
    expect(host.dragMove({ x: 5, y: 6 }).ok).toBe(true);
    expect(host.snapshot().pending).toBe(0);
    expect(host.snapshot().entities[0]).toMatchObject({ x: 5, y: 6 });
    const end = host.dragEnd();
    expect(end.ok).toBe(true);
    if (!end.ok) return;
    expect(host.snapshot().pending).toBe(1);
    host.settle(end.ticket.id, { status: 'rejected', error: 'Move refused.' });
    expect(await end.ticket.settled).toMatchObject({ status: 'rejected' });
    expect(host.snapshot().entities[0]).toMatchObject({ x: 0, y: 0 });
  });

  it('a drag that moved nothing returns an accepted ticket and no change', async () => {
    const host = manual([pt('a', 0, 0)]);
    host.dragBegin('a');
    const end = host.dragEnd();
    expect(end.ok).toBe(true);
    if (!end.ok) return;
    expect(await end.ticket.settled).toEqual({ status: 'accepted' });
  });
});

describe('dimension values', () => {
  it('stores degrees as deg, never the degree sign', () => {
    const host = new MemorySketchHost(frame, {
      entities: [pt('a', 0, 0), pt('b', 1, 0)],
      constraints: [{ id: 'ang', enabled: true, constraint: { kind: 'angle', a: 'l1', b: 'l2', value: { expr: '90 deg' } } }],
    });
    const r = host.editDimension('ang', '30°');
    expect(r.ok).toBe(true);
    const stored = host.snapshot().constraints[0]!.constraint as { value: { expr: string } };
    expect(stored.value.expr).toBe('30 deg');
  });

  it('adds mm to a bare length', () => {
    const host = new MemorySketchHost(frame, {
      entities: [pt('a', 0, 0), pt('b', 10, 0)],
      constraints: [{ id: 'd', enabled: true, constraint: { kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: { expr: '10 mm' } } }],
    });
    expect(host.editDimension('d', '40').ok).toBe(true);
    expect((host.snapshot().constraints[0]!.constraint as { value: { expr: string } }).value.expr).toBe('40 mm');
  });
});

describe('solver results in the snapshot', () => {
  it('carries mobility, radii and the not-converged status', () => {
    const host = new MemorySketchHost(frame, { entities: [pt('a', 0, 0)] });
    host.setFixtureStates({ ...UNSOLVED, status: 'notConverged', dof: null, mobility: { a: 'free' }, radii: { c: 4 } });
    const s = host.snapshot().states;
    expect(s.status).toBe('notConverged');
    expect(s.mobility.a).toBe('free');
    expect(s.radii).toEqual({ c: 4 });
  });
});

// Compile-time check that the memory host satisfies the narrow interface.
export const _typed: SketchHost = manual();

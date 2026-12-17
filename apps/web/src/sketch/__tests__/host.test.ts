import { describe, expect, it } from 'vitest';
import { frameFromReferencePlane } from '../plane/frame';
import { MemorySketchHost } from '../host/memory-host';
import { validateBatch } from '../host/validate';
import type { SketchBatch, SketchEntity } from '../model/types';

const frame = frameFromReferencePlane('plane-xy');
const pt = (id: string, x: number, y: number): SketchEntity => ({ id, kind: 'point', x, y });

function batch(entities: SketchEntity[], constraints: SketchBatch['constraints'] = []): SketchBatch {
  return { entities, constraints, deferred: [] };
}

describe('SketchHost validation', () => {
  it('rejects a duplicate id', () => {
    const err = validateBatch({ entities: [pt('a', 0, 0)], constraints: [] }, batch([pt('a', 1, 1)]));
    expect(err).toContain('already exists');
  });

  it('rejects a line that refers to a missing point', () => {
    const err = validateBatch({ entities: [], constraints: [] }, batch([pt('a', 0, 0), { id: 'l', kind: 'line', start: 'a', end: 'zz' }]));
    expect(err).toContain('zz');
  });

  it('rejects a constraint that refers to a missing entity', () => {
    const err = validateBatch({ entities: [], constraints: [] }, batch([pt('a', 0, 0)], [{ id: 'k', enabled: true, constraint: { kind: 'fixed', point: { entity: 'nope', point: 'self' } } }]));
    expect(err).toContain('nope');
  });
});

describe('MemorySketchHost', () => {
  it('adds a batch as one revision and notifies subscribers', () => {
    const host = new MemorySketchHost(frame);
    let seen = 0;
    host.subscribe(() => seen++);
    expect(host.addEntities(batch([pt('a', 0, 0)])).ok).toBe(true);
    expect(host.snapshot().entities).toHaveLength(1);
    expect(seen).toBe(1);
  });

  it('a failed add leaves the sketch unchanged', () => {
    const host = new MemorySketchHost(frame, { entities: [pt('a', 0, 0)] });
    const before = host.snapshot().revision;
    expect(host.addEntities(batch([pt('a', 1, 1)])).ok).toBe(false);
    expect(host.snapshot().revision).toBe(before);
  });

  it('drag moves a point and ends as one step', () => {
    const host = new MemorySketchHost(frame, { entities: [pt('a', 0, 0)] });
    expect(host.dragBegin('a').ok).toBe(true);
    expect(host.dragMove({ x: 3, y: 4 }).ok).toBe(true);
    expect(host.dragEnd().ok).toBe(true);
    expect(host.snapshot().entities[0]).toMatchObject({ x: 3, y: 4 });
    expect(host.dragMove({ x: 0, y: 0 }).ok).toBe(false);
  });

  it('edits a dimension and refuses non-positive or non-numeric input', () => {
    const host = new MemorySketchHost(frame, {
      entities: [pt('a', 0, 0), pt('b', 5, 0)],
      constraints: [{ id: 'd', enabled: true, constraint: { kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: { expr: '5 mm' } } }],
    });
    expect(host.editDimension('d', '12 mm').ok).toBe(true);
    expect(host.snapshot().constraints[0]!.constraint).toMatchObject({ value: { expr: '12 mm' } });
    expect(host.editDimension('d', '-3').ok).toBe(false);
    expect(host.editDimension('d', 'banana').ok).toBe(false);
  });

  it('ADR-013: deleting an original leaves the offset with the pairs that are left; the offset goes when none is left', () => {
    const host = new MemorySketchHost(frame, {
      entities: [
        pt('a', 0, 0), pt('b', 40, 0), { id: 'L1', kind: 'line', start: 'a', end: 'b' },
        pt('c', 0, 5), pt('d', 40, 5), { id: 'M1', kind: 'line', start: 'c', end: 'd' },
        pt('e', 0, 9), pt('f', 40, 9), { id: 'L2', kind: 'line', start: 'e', end: 'f' },
        pt('g', 0, 13), pt('h', 40, 13), { id: 'M2', kind: 'line', start: 'g', end: 'h' },
      ],
      constraints: [
        {
          id: 'off',
          enabled: true,
          constraint: {
            kind: 'offset',
            pairs: [
              { original: 'L1', copy: 'M1', side: 1 },
              { original: 'L2', copy: 'M2', side: 1 },
            ],
            value: { expr: '5 mm' },
          },
        },
      ],
    });
    expect(host.deleteItems(['L1']).ok).toBe(true);
    const left = host.snapshot().constraints.find((c) => c.id === 'off');
    expect(left?.constraint).toMatchObject({ kind: 'offset', pairs: [{ original: 'L2', copy: 'M2', side: 1 }] });
    expect(host.deleteItems(['L2']).ok).toBe(true);
    expect(host.snapshot().constraints.some((c) => c.id === 'off')).toBe(false);
  });

  it('deleting a point cascades to the lines and constraints that use it', () => {
    const host = new MemorySketchHost(frame, {
      entities: [pt('a', 0, 0), pt('b', 5, 0), { id: 'l', kind: 'line', start: 'a', end: 'b' }],
      constraints: [{ id: 'h', enabled: true, constraint: { kind: 'horizontal', line: 'l' } }],
    });
    expect(host.deleteItems(['a']).ok).toBe(true);
    expect(host.snapshot().entities.map((e) => e.id)).toEqual(['b']);
    expect(host.snapshot().constraints).toHaveLength(0);
  });

  it('reports the solver as unsolved unless a fixture supplies states', () => {
    const host = new MemorySketchHost(frame);
    expect(host.snapshot().states.status).toBe('unsolved');
  });

  it('selection is kept in the snapshot', () => {
    const host = new MemorySketchHost(frame, { entities: [pt('a', 0, 0)] });
    host.setSelection(['a']);
    expect(host.snapshot().selection).toEqual(['a']);
  });
});

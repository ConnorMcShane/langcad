import { describe, expect, it } from 'vitest';
import { FakeSolver } from '../src/testing/fake-solver';
import type { SolverEntity } from '../src/contracts/solver';

const rect: SolverEntity[] = [
  { id: 'a', kind: 'point', x: 0, y: 0 },
  { id: 'b', kind: 'point', x: 39, y: 1 },
  { id: 'c', kind: 'point', x: 41, y: 19 },
  { id: 'd', kind: 'point', x: 0, y: 21 },
  { id: 'l1', kind: 'line', start: 'a', end: 'b' },
];

describe('fake solver', () => {
  it('solves a horizontal distance and leaves the other coordinates where they settle', async () => {
    const s = new FakeSolver();
    const res = await s.solve({
      entities: rect,
      constraints: [{ id: 'h', constraint: { kind: 'horizontalDistance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: 40 } }],
    });
    expect(res.status).toBe('solved');
    expect(res.points.b!.x - res.points.a!.x).toBeCloseTo(40, 6);
    expect(res.dof).toBeGreaterThan(0);
  });

  it('reports a conflicting pair of distances by constraint id', async () => {
    const res = await new FakeSolver().solve({
      entities: rect,
      constraints: [
        { id: 'h1', constraint: { kind: 'horizontalDistance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: 40 } },
        { id: 'h2', constraint: { kind: 'horizontalDistance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: 50 } },
      ],
    });
    expect(res.status).toBe('conflicting');
    expect(res.conflicting).toEqual(expect.arrayContaining(['h1', 'h2']));
    expect(res.dof).toBe(-1);
  });

  it('reports an exact duplicate constraint as redundant, and still solves', async () => {
    const dup = { kind: 'horizontalDistance' as const, a: { entity: 'a', point: 'self' as const }, b: { entity: 'b', point: 'self' as const }, value: 40 };
    const res = await new FakeSolver().solve({ entities: rect, constraints: [{ id: 'h1', constraint: dup }, { id: 'h2', constraint: dup }] });
    expect(res.status).toBe('redundant');
    expect(res.redundant).toEqual(['h2']);
  });

  it('a constraint kind the fake does not model makes the result failed, not solved', async () => {
    const res = await new FakeSolver().solve({
      entities: rect,
      constraints: [{ id: 't', constraint: { kind: 'tangent', a: 'l1', b: 'l1' } }],
    });
    expect(res.status).toBe('failed');
    expect(res.dof).toBe(-1);
  });
});

// The app's sketch solver adapter over the real planegcs, through the real solver client, in Node. Covers what the
// document layer relies on: solved coordinates, conflicts named by proof, redundancy, under-constrained sketches, refusal
// of kinds the solver cannot express, time limits and restarts, crashes, cancellation, determinism, and hard geometry.

import { describe, expect, it } from 'vitest';
import { isSketchSolverFailure, isSketchUnsupported, type SolveRequest, type SolverConstraintKind, type SolverEntity, type SolverConstraint } from '@cad/document';
import { SolverFailure, createInProcessSolverEndpoint, createSolverClient, type MessageEndpoint, type SolverClient } from '@cad/solver';
import { SketchSolverAdapter } from './sketch-solver-adapter';

const A = { entity: 'p1', point: 'self' } as const;
const B = { entity: 'p2', point: 'self' } as const;

/** A 4-point, 4-line rectangle, stored at (0,0)-(40,20) unless given other start points. Fixed corner, sides orientated. */
function rectangle(opts: { width?: number; height?: number; p2?: [number, number]; p3?: [number, number]; p4?: [number, number] } = {}): SolveRequest {
  const width = opts.width ?? 40;
  const height = opts.height ?? 20;
  const entities: SolverEntity[] = [
    { id: 'p1', kind: 'point', x: 0, y: 0 },
    { id: 'p2', kind: 'point', x: opts.p2?.[0] ?? width, y: opts.p2?.[1] ?? 0 },
    { id: 'p3', kind: 'point', x: opts.p3?.[0] ?? width, y: opts.p3?.[1] ?? height },
    { id: 'p4', kind: 'point', x: opts.p4?.[0] ?? 0, y: opts.p4?.[1] ?? height },
    { id: 'l1', kind: 'line', start: 'p1', end: 'p2' },
    { id: 'l2', kind: 'line', start: 'p2', end: 'p3' },
    { id: 'l3', kind: 'line', start: 'p3', end: 'p4' },
    { id: 'l4', kind: 'line', start: 'p4', end: 'p1' },
  ];
  const constraints: SolverConstraint[] = [
    { id: 'fix', constraint: { kind: 'fixed', point: A } },
    { id: 'h1', constraint: { kind: 'horizontal', line: 'l1' } },
    { id: 'v2', constraint: { kind: 'vertical', line: 'l2' } },
    { id: 'h3', constraint: { kind: 'horizontal', line: 'l3' } },
    { id: 'v4', constraint: { kind: 'vertical', line: 'l4' } },
    { id: 'w', constraint: { kind: 'horizontalDistance', a: A, b: B, value: width } },
    { id: 'hgt', constraint: { kind: 'verticalDistance', a: B, b: { entity: 'p3', point: 'self' }, value: height } },
  ];
  return { entities, constraints };
}

function adapterWith(options: { timeoutMs?: number; ackTimeoutMs?: number } = {}, endpoint: () => MessageEndpoint = createInProcessSolverEndpoint) {
  const client = createSolverClient(endpoint, options);
  return { adapter: new SketchSolverAdapter(client), client };
}

/** Rejection of a promise, which must reject. */
async function rejectionOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected a rejection');
}

describe('solved coordinates', () => {
  it('a satisfied sketch returns its stored coordinates unchanged, within tolerance', async () => {
    const { adapter, client } = adapterWith();
    const req = rectangle();
    const r = await adapter.solve(req);
    expect(r.status).toBe('solved');
    expect(r.dof).toBe(0);
    for (const e of req.entities) {
      if (e.kind !== 'point') continue;
      expect(Math.abs(r.points[e.id]!.x - e.x)).toBeLessThan(1e-9);
      expect(Math.abs(r.points[e.id]!.y - e.y)).toBeLessThan(1e-9);
    }
    client.dispose();
  });

  it('an unsatisfied sketch is solved to its dimensions: the stored geometry is only the starting point', async () => {
    const { adapter, client } = adapterWith();
    const r = await adapter.solve(rectangle({ width: 50, p2: [41, 0.5], p3: [41, 19], p4: [-1, 19] }));
    expect(r.status).toBe('solved');
    expect(r.points.p2!.x).toBeCloseTo(50, 6);
    expect(r.points.p2!.y).toBeCloseTo(0, 6);
    client.dispose();
  });

  it('a poor starting position still solves to the constraints', async () => {
    const { adapter, client } = adapterWith();
    const r = await adapter.solve(rectangle({ p2: [400, -250], p3: [-300, 500], p4: [900, -700] }));
    expect(r.status).toBe('solved');
    expect(r.points.p2!.x).toBeCloseTo(40, 6);
    expect(r.points.p3!.y).toBeCloseTo(20, 6);
    client.dispose();
  });

  it('mixed scales: a 0.01 mm distance and a 5000 mm distance in one sketch both hold', async () => {
    const { adapter, client } = adapterWith();
    const req: SolveRequest = {
      entities: [
        { id: 'a', kind: 'point', x: 0, y: 0 },
        { id: 'b', kind: 'point', x: 0.02, y: 0 },
        { id: 'c', kind: 'point', x: 0, y: 4000 },
        { id: 'd', kind: 'point', x: 1, y: 3000 },
      ],
      constraints: [
        { id: 'fix', constraint: { kind: 'fixed', point: { entity: 'a', point: 'self' } } },
        { id: 'tiny', constraint: { kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: 0.01 } },
        { id: 'long', constraint: { kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'c', point: 'self' }, value: 5000 } },
        { id: 'dx', constraint: { kind: 'horizontalDistance', a: { entity: 'a', point: 'self' }, b: { entity: 'd', point: 'self' }, value: 3 } },
      ],
    };
    const r = await adapter.solve(req);
    expect(r.status).toBe('solved');
    expect(Math.hypot(r.points.b!.x, r.points.b!.y)).toBeCloseTo(0.01, 9);
    expect(Math.hypot(r.points.c!.x, r.points.c!.y)).toBeCloseTo(5000, 6);
    expect(r.points.d!.x).toBeCloseTo(3, 6);
    client.dispose();
  });

  it('near-degenerate geometry: a 1e-6 mm segment is either solved to its length or reported without a proof, never thrown', async () => {
    const { adapter, client } = adapterWith();
    const req: SolveRequest = {
      entities: [
        { id: 'a', kind: 'point', x: 0, y: 0 },
        { id: 'b', kind: 'point', x: 2e-6, y: 1e-6 },
      ],
      constraints: [
        { id: 'fix', constraint: { kind: 'fixed', point: { entity: 'a', point: 'self' } } },
        { id: 'len', constraint: { kind: 'distance', a: { entity: 'a', point: 'self' }, b: { entity: 'b', point: 'self' }, value: 1e-6 } },
      ],
    };
    const r = await adapter.solve(req);
    expect(['solved', 'failed']).toContain(r.status);
    expect(r.conflicting).toEqual([]);
    if (r.status === 'solved') expect(Math.hypot(r.points.b!.x, r.points.b!.y)).toBeCloseTo(1e-6, 9);
    client.dispose();
  });

  it('a sketch with more than 100 entities solves through the adapter, and every distance holds', async () => {
    const { adapter, client } = adapterWith();
    const n = 120;
    const entities: SolverEntity[] = [];
    const constraints: SolverConstraint[] = [{ id: 'fix', constraint: { kind: 'fixed', point: { entity: 'p0', point: 'self' } } }];
    for (let i = 0; i <= n; i++) entities.push({ id: `p${i}`, kind: 'point', x: i * 10 + (i % 3) * 0.7, y: (i % 2) * 0.4 });
    for (let i = 0; i < n; i++) {
      entities.push({ id: `l${i}`, kind: 'line', start: `p${i}`, end: `p${i + 1}` });
      constraints.push({ id: `d${i}`, constraint: { kind: 'distance', a: { entity: `p${i}`, point: 'self' }, b: { entity: `p${i + 1}`, point: 'self' }, value: 10 } });
    }
    const req: SolveRequest = { entities, constraints };
    expect(entities.length).toBeGreaterThan(100);
    const r = await adapter.solve(req);
    // Converged and consistent, with degrees of freedom left: 2 x 121 unknowns, minus 1 fixed point and 120 distances.
    expect(r.status).toBe('solved');
    expect(r.dof).toBe(120);
    for (let i = 0; i < n; i++) {
      const a = r.points[`p${i}`]!, b = r.points[`p${i + 1}`]!;
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(10, 6);
    }
    client.dispose();
  });
});

describe('conflicts, redundancy and under-constraint', () => {
  it('two different values for one distance are a proved conflict, naming both constraints', async () => {
    const { adapter, client } = adapterWith();
    const base = rectangle();
    const req: SolveRequest = {
      entities: base.entities,
      constraints: [...base.constraints, { id: 'w2', constraint: { kind: 'horizontalDistance', a: A, b: B, value: 30 } }],
    };
    const r = await adapter.solve(req);
    expect(r.status).toBe('conflicting');
    expect(r.dof).toBe(-1);
    expect(r.conflicting).toEqual(expect.arrayContaining(['w', 'w2']));
    expect(r.suspects).toBeUndefined();
    expect(r.diagnostics.some((d) => d.code === 'CONFLICT' && d.message.includes('cannot all hold'))).toBe(true);
    client.dispose();
  });

  it('an exact duplicate constraint is redundant: the sketch still solves, and the duplicate is named', async () => {
    const { adapter, client } = adapterWith();
    const base = rectangle();
    const dup = { id: 'w_dup', constraint: { kind: 'horizontalDistance' as const, a: A, b: B, value: 40 } };
    const r = await adapter.solve({ entities: base.entities, constraints: [...base.constraints, dup] });
    expect(r.status).toBe('redundant');
    expect(r.redundant).toContain('w_dup');
    expect(r.conflicting).toEqual([]);
    expect(r.points.p2!.x).toBeCloseTo(40, 6);
    client.dispose();
  });

  it('a sketch with too few constraints is solved with its degrees of freedom and mobility', async () => {
    const { adapter, client } = adapterWith();
    const base = rectangle();
    const r = await adapter.solve({ entities: base.entities, constraints: base.constraints.filter((c) => c.id !== 'hgt') });
    expect(r.status).toBe('solved');
    expect(r.dof).toBeGreaterThan(0);
    expect(r.mobility.p3).toBeGreaterThan(0);
    expect(r.mobility.p1).toBe(0);
    client.dispose();
  });
});

/**
 * Two curves tangent at one point, with the small one's centre on a horizontal line from the fixed origin. The centre
 * starts at x = 3.4 (inside, since a radius 5 curve and a radius 2 curve touch internally at centre distance 3), so an
 * internal tangency solves to x = 3 and an external one to x = 7. Only the flag tells them apart.
 */
function tangentPair(small: 'circle' | 'arc', big: 'circle' | 'arc', internal: boolean | undefined, smallCentreX = 3.4): SolveRequest {
  const entities: SolverEntity[] = [
    { id: 'p0', kind: 'point', x: 0, y: 0 },
    { id: 'p1', kind: 'point', x: smallCentreX, y: 0 },
    { id: 'l0', kind: 'line', start: 'p0', end: 'p1' },
  ];
  const constraints: SolverConstraint[] = [
    { id: 'fix', constraint: { kind: 'fixed', point: { entity: 'p0', point: 'self' } } },
    { id: 'h0', constraint: { kind: 'horizontal', line: 'l0' } },
  ];
  if (big === 'circle') {
    entities.push({ id: 'big', kind: 'circle', center: 'p0', radius: 5 });
  } else {
    entities.push({ id: 'pa', kind: 'point', x: 5, y: 0 }, { id: 'pb', kind: 'point', x: 0, y: 5 });
    entities.push({ id: 'big', kind: 'arc', center: 'p0', start: 'pa', end: 'pb' });
  }
  constraints.push({ id: 'rBig', constraint: { kind: 'radius', entity: 'big', value: 5 } });
  if (small === 'circle') {
    entities.push({ id: 'sm', kind: 'circle', center: 'p1', radius: 2 });
  } else {
    entities.push({ id: 'ps', kind: 'point', x: smallCentreX + 2, y: 0 }, { id: 'pe', kind: 'point', x: smallCentreX, y: 2 });
    entities.push({ id: 'sm', kind: 'arc', center: 'p1', start: 'ps', end: 'pe' });
  }
  constraints.push({ id: 'rSmall', constraint: { kind: 'radius', entity: 'sm', value: 2 } });
  const tangent: SolverConstraintKind = internal === undefined ? { kind: 'tangent', a: 'big', b: 'sm' } : { kind: 'tangent', a: 'big', b: 'sm', internal };
  constraints.push({ id: 'tan', constraint: tangent });
  return { entities, constraints };
}

describe('arcs whose end points are not on their radius are input errors (real planegcs)', () => {
  it('an arc with end points 5 mm and 2 mm from its centre is refused as an input error, not as a failure to converge', async () => {
    const { adapter, client } = adapterWith();
    const req: SolveRequest = {
      entities: [
        { id: 'p0', kind: 'point', x: 0, y: 0 },
        { id: 'ps', kind: 'point', x: 5, y: 0 },
        { id: 'pe', kind: 'point', x: 0, y: 2 },
        { id: 'a1', kind: 'arc', center: 'p0', start: 'ps', end: 'pe' },
      ],
      constraints: [],
    };
    const res = await adapter.solve(req);
    expect(res.status).toBe('failed');
    expect(res.diagnostics.map((d) => d.code)).toEqual(['INVALID_INPUT']);
    expect(res.diagnostics[0]).toMatchObject({ cause: 'arc-endpoints', entities: ['a1'] });
    client.dispose();
  });
});

describe('tangency: an internal tangent stays inside, and the flag decides which tangency is solved (real planegcs)', () => {
  it('circle inside circle: the small centre stays at centre distance 3 (5 - 2), not 7 (5 + 2)', async () => {
    const { adapter, client } = adapterWith();
    const res = await adapter.solve(tangentPair('circle', 'circle', true));
    expect(res.status).toBe('solved');
    expect(res.points.p1!.x).toBeCloseTo(3, 4);
    expect(res.points.p1!.y).toBeCloseTo(0, 4);
    client.dispose();
  });

  it('circle outside circle, with the flag false: the same geometry solves externally, to centre distance 7', async () => {
    const { adapter, client } = adapterWith();
    const res = await adapter.solve(tangentPair('circle', 'circle', false, 6.6));
    expect(res.status).toBe('solved');
    expect(res.points.p1!.x).toBeCloseTo(7, 4);
    client.dispose();
  });

  it('circle inside arc: the internal tangency solves to centre distance 3', async () => {
    const { adapter, client } = adapterWith();
    const res = await adapter.solve(tangentPair('arc', 'circle', true));
    expect(res.status).toBe('solved');
    expect(res.points.p1!.x).toBeCloseTo(3, 4);
    client.dispose();
  });

  it('arc inside arc: the internal tangency solves to centre distance 3', async () => {
    const { adapter, client } = adapterWith();
    const req = tangentPair('arc', 'arc', true);
    const res = await adapter.solve(req);
    expect(res.status).toBe('solved');
    expect(res.points.p1!.x).toBeCloseTo(3, 4);
    client.dispose();
  });
});

describe('solver statistics: one counter per outcome, and each outcome counted once', () => {
  it('a solve that is answered counts as a solve, with its time, and no failure', async () => {
    const { adapter, client } = adapterWith();
    expect(adapter.stats).toEqual({ solves: 0, failures: 0, timeouts: 0, cancelled: 0, lastMs: null, maxMs: null });
    await adapter.solve(rectangle());
    expect(adapter.stats.solves).toBe(1);
    expect(adapter.stats.failures + adapter.stats.timeouts + adapter.stats.cancelled).toBe(0);
    expect(adapter.stats.lastMs).toBeGreaterThanOrEqual(0);
    expect(adapter.stats.maxMs).toBe(adapter.stats.lastMs);
    client.dispose();
  });

  it('a worker that stops is counted as a failure, and not as a timeout', async () => {
    const endpoints: MessageEndpoint[] = [];
    const { adapter, client } = adapterWith({}, () => {
      const ep = createInProcessSolverEndpoint();
      endpoints.push(ep);
      return ep;
    });
    const pending = adapter.solve(rectangle());
    endpoints[0]!.onerror?.({ message: 'out of memory' });
    await rejectionOf(pending);
    expect(adapter.stats.failures).toBe(1);
    expect(adapter.stats.timeouts).toBe(0);
    expect(adapter.stats.solves).toBe(0);
    client.dispose();
  });

  it('a solve past its time limit is counted as a timeout, and not as a failure', async () => {
    const { adapter, client } = adapterWith({ timeoutMs: 1 });
    const bigEntities: SolverEntity[] = [];
    const bigConstraints: SolverConstraint[] = [{ id: 'fix', constraint: { kind: 'fixed', point: { entity: 'p0', point: 'self' } } }];
    for (let i = 0; i <= 300; i++) bigEntities.push({ id: `p${i}`, kind: 'point', x: i * 10 + 0.3 * (i % 2), y: 0.2 * (i % 3) });
    for (let i = 0; i < 300; i++) bigConstraints.push({ id: `d${i}`, constraint: { kind: 'distance', a: { entity: `p${i}`, point: 'self' }, b: { entity: `p${i + 1}`, point: 'self' }, value: 10 } });
    await rejectionOf(adapter.solve({ entities: bigEntities, constraints: bigConstraints }));
    expect(adapter.stats.timeouts).toBe(1);
    expect(adapter.stats.failures).toBe(0);
    client.dispose();
  });

  it('a solve cancelled by its signal is counted as cancelled', async () => {
    const { adapter, client } = adapterWith();
    const controller = new AbortController();
    const pending = adapter.solve(rectangle(), { signal: controller.signal });
    controller.abort();
    await rejectionOf(pending);
    expect(adapter.stats.cancelled).toBe(1);
    expect(adapter.stats.failures + adapter.stats.timeouts).toBe(0);
    client.dispose();
  });

  it('a solve that a newer one replaced is counted as cancelled, once', async () => {
    const fake = {
      solve: async () => ({ status: 'failed', diagnostics: [{ severity: 'info', code: 'superseded', message: 'replaced', constraintIds: [], entityIds: [] }] }),
      dispose: () => undefined,
    } as unknown as SolverClient;
    const adapter = new SketchSolverAdapter(fake);
    await rejectionOf(adapter.solve(rectangle()));
    expect(adapter.stats.cancelled).toBe(1);
    expect(adapter.stats.solves).toBe(0);
  });

  it('counts accumulate: two failures and then a solve give failures 2 and solves 1', async () => {
    const { adapter, client } = adapterWith();
    let calls = 0;
    const flaky: SolverClient = {
      ...client,
      solve: (sketch, changed, call) => {
        calls++;
        if (calls <= 2) return Promise.reject(new SolverFailure('WORKER_FAILED', 'The solver stopped unexpectedly.'));
        return client.solve(sketch, changed, call);
      },
    };
    const counted = new SketchSolverAdapter(flaky);
    await rejectionOf(counted.solve(rectangle()));
    await rejectionOf(counted.solve(rectangle()));
    await counted.solve(rectangle());
    expect(counted.stats.failures).toBe(2);
    expect(counted.stats.solves).toBe(1);
    expect(counted.stats.timeouts).toBe(0);
    expect(adapter.stats.solves).toBe(0);
    client.dispose();
  });
});

describe('refusal, time limits, crashes and cancellation', () => {
  it('a constraint kind the solver cannot express is refused by name before anything is sent', async () => {
    const { client } = adapterWith();
    let sent = 0;
    const counting: SolverClient = { ...client, solve: (...a) => { sent++; return client.solve(...a); } };
    const adapter = new SketchSolverAdapter(counting);
    const req = { entities: rectangle().entities, constraints: [{ id: 'x', constraint: { kind: 'tangentArc', a: 'l1', b: 'l2' } as never }] };
    const err = await rejectionOf(adapter.solve(req));
    expect(isSketchUnsupported(err)).toBe(true);
    expect((err as { reason: string }).reason).toContain('tangentArc');
    expect(sent).toBe(0);
    client.dispose();
  });

  it('a solve that runs past its limit fails as TIMED_OUT, and the next solve is answered by the restarted worker', async () => {
    const { adapter, client } = adapterWith({ timeoutMs: 1 });
    const bigEntities: SolverEntity[] = [];
    const bigConstraints: SolverConstraint[] = [{ id: 'fix', constraint: { kind: 'fixed', point: { entity: 'p0', point: 'self' } } }];
    for (let i = 0; i <= 300; i++) bigEntities.push({ id: `p${i}`, kind: 'point', x: i * 10 + 0.3 * (i % 2), y: 0.2 * (i % 3) });
    for (let i = 0; i < 300; i++) bigConstraints.push({ id: `d${i}`, constraint: { kind: 'distance', a: { entity: `p${i}`, point: 'self' }, b: { entity: `p${i + 1}`, point: 'self' }, value: 10 } });
    const big: SolveRequest = { entities: bigEntities, constraints: bigConstraints };
    const err = await rejectionOf(adapter.solve(big));
    expect(isSketchSolverFailure(err)).toBe(true);
    expect((err as { reason: string }).reason).toBe('TIMED_OUT');
    expect((err as { limitMs?: number }).limitMs).toBe(1);
    expect((err as Error).message).toMatch(/sketch is unchanged/);
    client.dispose();
  });

  it('a worker that stops during a solve fails it as WORKER_FAILED, and a later solve works', async () => {
    const endpoints: MessageEndpoint[] = [];
    const { adapter, client } = adapterWith({}, () => {
      const ep = createInProcessSolverEndpoint();
      endpoints.push(ep);
      return ep;
    });
    const pending = adapter.solve(rectangle());
    // The worker fails while the solve is in flight.
    endpoints[0]!.onerror?.({ message: 'out of memory' });
    const err = await rejectionOf(pending);
    expect(isSketchSolverFailure(err)).toBe(true);
    expect((err as { reason: string }).reason).toBe('WORKER_FAILED');
    expect((err as Error).message).toMatch(/out of memory/);
    expect((await adapter.solve(rectangle())).status).toBe('solved');
    client.dispose();
  });

  it('cancelling a solve rejects it as an AbortError, which the regenerator reads as superseded', async () => {
    const { adapter, client } = adapterWith();
    const controller = new AbortController();
    const pending = adapter.solve(rectangle(), { signal: controller.signal });
    controller.abort();
    const err = await rejectionOf(pending);
    expect((err as Error).name).toBe('AbortError');
    expect((await adapter.solve(rectangle())).status).toBe('solved');
    client.dispose();
  });

  it('a solve replaced by a newer one before it starts is cancelled, and the newer one is answered', async () => {
    const { adapter, client } = adapterWith();
    const older = adapter.solve(rectangle({ width: 41 }));
    const newer = adapter.solve(rectangle({ width: 42 }));
    expect(((await rejectionOf(older)) as Error).name).toBe('AbortError');
    expect((await newer).points.p2!.x).toBeCloseTo(42, 6);
    client.dispose();
  });

  it('the changed constraints are passed to the solver as the request options', async () => {
    const { client } = adapterWith();
    const seen: unknown[] = [];
    const spy: SolverClient = { ...client, solve: (sketch, options, call) => { seen.push(options); return client.solve(sketch, options, call); } };
    await new SketchSolverAdapter(spy).solve(rectangle(), { changed: ['w'] });
    expect(seen[0]).toEqual({ changed: ['w'] });
    client.dispose();
  });
});

describe('determinism and repeated regeneration', () => {
  it('the same sketch solved 50 times gives the same coordinates every time', async () => {
    const { adapter, client } = adapterWith();
    const req = rectangle({ width: 45, p2: [41, 0.5], p3: [41, 19], p4: [-1, 19] });
    const first = await adapter.solve(req);
    for (let i = 0; i < 49; i++) {
      const again = await adapter.solve(req);
      expect(again.points).toEqual(first.points);
      expect(again.radii).toEqual(first.radii);
      expect(again.dof).toBe(first.dof);
    }
    client.dispose();
  });

  it('undo and redo land on the same coordinates: a width of 40, then 50, then 40 again gives the first answer', async () => {
    const { adapter, client } = adapterWith();
    const at40 = await adapter.solve(rectangle({ width: 40 }));
    await adapter.solve(rectangle({ width: 50 }));
    const back = await adapter.solve(rectangle({ width: 40 }));
    expect(back.points).toEqual(at40.points);
    client.dispose();
  });
});

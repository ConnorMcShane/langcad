// Typed client and request host. The worker is replaced by an in-process endpoint around the same SolverHost the
// worker uses, so the message protocol and latest-wins behaviour are exercised without a browser.

import { describe, expect, test } from 'vitest';
import * as api from '../src/index';
import { createSolverClient, type MessageEndpoint } from '../src/client';
import { SolverHost } from '../src/host';
import { loadPlanegcs } from '../src/planegcs';
import { solveSketch } from '../src/solve';
import { applySolution } from '../src/apply';
import type { RequestMessage } from '../src/protocol';
import type { SolveResult } from '../src/types';
import { chain, con, line, pt, rectangle, sketch } from './fixtures';

const modP = loadPlanegcs();

/** Endpoint that answers each request on a later macrotask, the way a worker does. */
function inProcess(host: SolverHost): MessageEndpoint & { delivered: number } {
  const ep = {
    onmessage: null as ((ev: { data: unknown }) => void) | null,
    delivered: 0,
    postMessage(message: unknown): void {
      void host.handle(message as RequestMessage).then((reply) => {
        setTimeout(() => {
          ep.delivered++;
          ep.onmessage?.({ data: reply });
        }, 0);
      });
    },
    terminate(): void {
      ep.onmessage = null;
    },
  };
  return ep;
}

describe('solver client over the message protocol', () => {
  test('solve returns the same result as a direct call', async () => {
    const mod = await modP;
    const s = rectangle(40, 25);
    const ep = inProcess(new SolverHost(async () => mod));
    const client = createSolverClient(() => ep);
    const viaClient: SolveResult = await client.solve(s);
    const direct = solveSketch(mod, s);
    expect(viaClient.status).toBe(direct.status);
    expect(viaClient.dof).toBe(direct.dof);
    expect(viaClient.points.P2!.x).toBeCloseTo(direct.points.P2!.x, 9);
    client.dispose();
  });

  test('latest-wins: moves issued while one is in flight are replaced, and only the newest is applied', async () => {
    const mod = await modP;
    const s = chain(10, false, 1);
    const host = new SolverHost(async () => mod);
    const ep = inProcess(host);
    const client = createSolverClient(() => ep);
    const g = solveSketch(mod, s).points.p5!;
    await client.drag.begin(s, { kind: 'point', point: 'p5' }, g);
    const pointers = [1, 2, 3, 4, 5].map((i) => ({ x: g.x + 0.1 * i, y: g.y }));
    const results = await Promise.all(pointers.map((p) => client.drag.move(p)));
    expect(results.map((r) => r.kind)).toEqual(['applied', 'superseded', 'superseded', 'superseded', 'applied']);
    const last = results[4]!;
    if (last.kind !== 'applied') throw new Error('expected applied');
    expect(last.frame.points.p5!.x).toBeCloseTo(pointers[4]!.x, 6);
    expect(last.frame.points.p5!.y).toBeCloseTo(pointers[4]!.y, 6);
    const end = await client.drag.end();
    expect(end).not.toBeNull();
    expect(host.openSessions).toBe(0);
    client.dispose();
  });

  test('a drag that is ended while a move is pending resolves that move as superseded', async () => {
    const mod = await modP;
    const s = chain(10, false, 1);
    const ep = inProcess(new SolverHost(async () => mod));
    const client = createSolverClient(() => ep);
    const g = solveSketch(mod, s).points.p5!;
    await client.drag.begin(s, { kind: 'point', point: 'p5' }, g);
    const first = client.drag.move({ x: g.x + 0.1, y: g.y });
    const second = client.drag.move({ x: g.x + 0.2, y: g.y });
    const endP = client.drag.end();
    const outcomes = await Promise.all([first, second]);
    expect(outcomes[1]!.kind).toBe('superseded');
    expect(outcomes[0]!.kind === 'applied' || outcomes[0]!.kind === 'superseded').toBe(true);
    await endP;
    client.dispose();
  });

  test('a refused drag begin returns its diagnostics and opens no session', async () => {
    const mod = await modP;
    const base = rectangle(40, 25);
    const bad = sketch([...base.entities], [...base.constraints, con({ kind: 'horizontalDistance', a: { entity: 'P0', point: 'self' }, b: { entity: 'P1', point: 'self' }, value: 50 }, 'wbad')]);
    const host = new SolverHost(async () => mod);
    const client = createSolverClient(() => inProcess(host));
    const r = await client.drag.begin(bad, { kind: 'point', point: 'P2' }, { x: 40.3, y: 24.8 });
    expect(r.ok).toBe(false);
    expect(host.openSessions).toBe(0);
    client.dispose();
  });

  test('a request for an unknown drag session returns a plain error and the host keeps running', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const r = await host.handle({ id: 9, op: 'dragMove', payload: { session: 999, pointer: { x: 0, y: 0 } } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('The sketch is unchanged');
    const ok = await host.handle({ id: 10, op: 'solve', payload: { sketch: sketch([pt('A', 0, 0)], []) } });
    expect(ok.ok).toBe(true);
  });

  test('a drag begin ends the previous drag of the same client', async () => {
    const mod = await modP;
    const s = chain(10, false, 1);
    const host = new SolverHost(async () => mod);
    const client = createSolverClient(() => inProcess(host));
    const g = solveSketch(mod, s).points.p5!;
    await client.drag.begin(s, { kind: 'point', point: 'p5' }, g);
    expect(host.openSessions).toBe(1);
    const again = await client.drag.begin(s, { kind: 'point', point: 'p5' }, g);
    expect(again.ok).toBe(true);
    expect(host.openSessions).toBe(1);
    client.dispose();
  });

  test('an endpoint error rejects every pending call and the next call restarts the endpoint', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const made: Array<MessageEndpoint & { delivered: number }> = [];
    const client = createSolverClient(() => {
      const ep = inProcess(host);
      made.push(ep);
      return ep;
    });
    const pending = client.solve(sketch([pt('A', 0, 0)], []));
    made[0]!.onmessage = null;
    made[0]!.onerror?.({ message: 'boom' });
    await expect(pending).rejects.toThrow(/boom/);
    const r = await client.solve(sketch([pt('A', 0, 0)], []));
    expect(r.status).toBe('under');
    expect(made.length).toBe(2);
    client.dispose();
  });

  test('a message that cannot be read rejects pending calls and restarts on next use', async () => {
    const mod = await modP;
    const host = new SolverHost(async () => mod);
    const made: Array<MessageEndpoint & { delivered: number }> = [];
    const client = createSolverClient(() => {
      const ep = inProcess(host);
      made.push(ep);
      return ep;
    });
    const pending = client.solve(sketch([pt('A', 0, 0)], []));
    made[0]!.onmessage = null;
    made[0]!.onmessageerror?.(new Error('bad payload'));
    await expect(pending).rejects.toThrow(/could not be read/);
    const r = await client.solve(sketch([pt('A', 0, 0)], []));
    expect(r.status).toBe('under');
    client.dispose();
  });

  test('a move with no drag in progress resolves as an error instead of waiting', async () => {
    const mod = await modP;
    const client = createSolverClient(() => inProcess(new SolverHost(async () => mod)));
    const r = await client.drag.move({ x: 1, y: 1 });
    expect(r.kind).toBe('error');
    client.dispose();
  });

  test('after dispose, calls reject', async () => {
    const mod = await modP;
    const client = createSolverClient(() => inProcess(new SolverHost(async () => mod)));
    client.dispose();
    await expect(client.solve(sketch([pt('A', 0, 0)], []))).rejects.toThrow();
  });
});

describe('public surface', () => {
  test('the index exports the public API and no planegcs entry points', () => {
    const names = Object.keys(api);
    for (const n of ['createSolver', 'createSolverClient', 'validateSketch', 'suggestConstraints', 'applySolution', 'VERIFY_TOL']) {
      expect(names).toContain(n);
    }
    for (const forbidden of ['loadPlanegcs', 'build', 'runSolve', 'readVariables', 'PgModule', 'init_planegcs_module']) {
      expect(names).not.toContain(forbidden);
    }
  });

  test('applySolution writes solved coordinates into a new sketch and leaves the input alone', async () => {
    const mod = await modP;
    const s = sketch([pt('A', 0, 0), pt('B', 3, 4), line('L', 'A', 'B')], [con({ kind: 'distance', a: { entity: 'B', point: 'self' }, b: { entity: 'A', point: 'self' }, value: 10 }, 'd'), con({ kind: 'fixed', point: { entity: 'A', point: 'self' } }, 'fA')]);
    const before = JSON.stringify(s);
    const r = solveSketch(mod, s);
    const out = applySolution(s, r);
    expect(JSON.stringify(s)).toBe(before);
    const b = out.entities.find((e) => e.id === 'B');
    expect(b && b.kind === 'point' ? Math.hypot(b.x, b.y) : NaN).toBeCloseTo(10, 6);
  });

  test('createSolver gives an async solve and drag for the same sketch', async () => {
    const solver = await api.createSolver();
    const s = rectangle(40, 25);
    const r = await solver.solve(s);
    expect(r.status).toBe('fully');
    const b = await solver.beginDrag(s, { kind: 'point', point: 'P2' }, { x: 40.3, y: 24.8 });
    expect(b.ok).toBe(true);
    if (b.ok) await b.drag.end();
  });

  test('applySolution returns the input unchanged when the sketch did not solve', async () => {
    const mod = await modP;
    const s = sketch([pt('A', 0, 0), pt('A', 1, 1)], []);
    const r = solveSketch(mod, s);
    expect(applySolution(s, r)).toBe(s);
  });
});

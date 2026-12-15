// A newer solve request replaces an older one that is still waiting. The older one answers without running.

import { expect, test } from 'vitest';
import { loadPlanegcs } from '../src/planegcs';
import { SolverHost } from '../src/host';
import { planted } from './planted';
import type { SolveResult } from '../src/types';

test('a waiting solve is superseded by a newer solve request', async () => {
  const host = new SolverHost(() => loadPlanegcs());
  const p = planted(540001);
  const sketch = { entities: p.entities, constraints: p.constraints } as never;
  const older = host.handle({ id: 1, op: 'solve', payload: { sketch } });
  const newer = host.handle({ id: 2, op: 'solve', payload: { sketch } });
  const a = await older;
  const b = await newer;
  expect(a.ok).toBe(true);
  expect(b.ok).toBe(true);
  if (!a.ok || !b.ok) return;
  const ra = a.result as SolveResult;
  expect(ra.status).toBe('failed');
  expect(ra.solved).toBe(false);
  expect(ra.diagnostics.map((d) => d.code)).toContain('superseded');
  expect((b.result as SolveResult).solved).toBe(true);
});

test('a solve stops before its next solver call when a newer request arrives', async () => {
  const mod = await loadPlanegcs();
  const { solveSketch } = await import('../src/solve');
  const p = planted(540002);
  // The check is made before each solver call. The first check is at entry; from the second on, report that a newer
  // request has arrived, so the solve stops before its first planegcs call.
  let checks = 0;
  const r = solveSketch(mod, { entities: p.entities, constraints: p.constraints } as never, { superseded: () => ++checks > 1 });
  expect(r.solved).toBe(false);
  expect(r.status).toBe('failed');
  expect(r.diagnostics.map((d) => d.code)).toContain('superseded');
  expect(checks).toBe(2);
});

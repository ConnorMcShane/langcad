// Ordering benchmark: a 500-feature document must order in near-linear time. The comparison count
// is deterministic and is the main assertion. The wall-clock bound is generous, so slow CI does not flake.
import { describe, expect, it } from 'vitest';
import { type Graph, type OrderStats, topologicalOrder } from '../src/graph/graph';

/** A synthetic graph: node i depends on up to three earlier nodes chosen by a seeded generator. */
function syntheticGraph(n: number, seed: number): Graph {
  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const nodes = Array.from({ length: n }, (_, i) => `f:${i}`);
  const deps = new Map<string, Set<string>>();
  const dependents = new Map<string, Set<string>>();
  const priority = new Map<string, number>();
  nodes.forEach((node, i) => {
    priority.set(node, i);
    const d = new Set<string>();
    if (i > 0) {
      const k = Math.min(i, 1 + Math.floor(rand() * 3));
      for (let j = 0; j < k; j++) d.add(nodes[Math.floor(rand() * i)]!);
    }
    deps.set(node, d);
    if (!dependents.has(node)) dependents.set(node, new Set());
    for (const x of d) {
      if (!dependents.has(x)) dependents.set(x, new Set());
      dependents.get(x)!.add(node);
    }
  });
  return { nodes, bodyInputs: new Map(), deps, dependents, priority, issues: [] };
}

describe('ordering benchmark', () => {
  it('orders 500 features with a valid order and a bounded number of heap comparisons', () => {
    const g = syntheticGraph(500, 7);
    const stats: OrderStats = { comparisons: 0 };
    const order = topologicalOrder(g, new Set(), stats);
    expect(order).toHaveLength(500);
    const pos = new Map(order.map((n, i) => [n, i] as const));
    for (const [n, ds] of g.deps) for (const d of ds) expect(pos.get(d)!).toBeLessThan(pos.get(n)!);
    // Heap ordering: comparisons stay within a small multiple of n log2 n. A quadratic scan would be ~n^2/2.
    const bound = 4 * 500 * Math.log2(500);
    expect(stats.comparisons).toBeLessThan(bound);
    expect(stats.comparisons).toBeLessThan((500 * 499) / 8);
  });

  it('gives the same order every time for the same graph', () => {
    const g = syntheticGraph(500, 11);
    expect(topologicalOrder(g, new Set())).toEqual(topologicalOrder(g, new Set()));
  });

  it('runs well within a generous wall-clock bound', () => {
    const g = syntheticGraph(500, 3);
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) topologicalOrder(g, new Set());
    const per = (performance.now() - t0) / 20;
    expect(per).toBeLessThan(200);
  });

  it('comparison counts grow far slower than quadratically from 200 to 500 features', () => {
    const count = (n: number) => {
      const stats: OrderStats = { comparisons: 0 };
      topologicalOrder(syntheticGraph(n, 5), new Set(), stats);
      return stats.comparisons;
    };
    const small = count(200);
    const large = count(500);
    // Linear growth would give 2.5x, n log n about 2.8x, quadratic 6.25x.
    expect(large / Math.max(small, 1)).toBeLessThan(4.5);
  });
});

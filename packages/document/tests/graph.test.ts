import { describe, expect, it } from 'vitest';
import { buildGraph, dirtyClosure, featureNode, findCycles, paramNode, topologicalOrder } from '../src/graph/graph';
import { replaceFeature, sampleDocument, setParamExpr } from '../src/testing/fixtures';
import type { ModelDocument } from '../src/schema/types';

describe('graph', () => {
  it('parameter and feature edges follow the expressions and references', () => {
    const g = buildGraph(sampleDocument());
    expect(g.deps.get(paramNode('pFR'))!.has(paramNode('pH'))).toBe(true);
    expect(g.deps.get(paramNode('pFR'))!.has(paramNode('pD'))).toBe(true);
    expect(g.deps.get(featureNode('f3'))!.has(paramNode('pFR'))).toBe(true);
    expect(g.deps.get(featureNode('f3'))!.has(featureNode('f2'))).toBe(true);
    expect(g.deps.get(featureNode('f6'))!.has(featureNode('f5'))).toBe(true);
    expect(findCycles(g)).toHaveLength(0);
    expect(g.issues).toEqual([]);
  });

  it('an independent body is not a dependency of another body', () => {
    const g = buildGraph(sampleDocument());
    expect(g.deps.get(featureNode('f3'))!.has(featureNode('f5'))).toBe(false);
    expect(g.deps.get(featureNode('f2'))!.has(featureNode('f6'))).toBe(false);
  });

  it('dirty closure contains a node and everything downstream of it, and nothing else', () => {
    const g = buildGraph(sampleDocument());
    const dirty = dirtyClosure(g, [paramNode('pD2')]);
    expect(dirty.has(featureNode('f5'))).toBe(true);
    expect(dirty.has(featureNode('f6'))).toBe(true);
    expect(dirty.has(featureNode('f2'))).toBe(false);
    expect(dirty.has(featureNode('f3'))).toBe(false);
    expect(dirty.has(paramNode('pD'))).toBe(false);
  });

  it('a parameter cycle is detected and names both parameters', () => {
    const doc = setParamExpr(setParamExpr(sampleDocument(), 'chamfer', 'fillet_radius * 2'), 'fillet_radius', 'chamfer + 0 mm');
    const cycles = findCycles(buildGraph(doc));
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toEqual(expect.arrayContaining([paramNode('pC'), paramNode('pFR')]));
  });

  it('a cycle through feature references is detected', () => {
    let doc: ModelDocument = sampleDocument();
    doc = replaceFeature(doc, 'f2', (f) => ({
      ...f,
      extent: {
        kind: 'toFace',
        face: { featureId: 'f6', type: 'face', key: 'x', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 0] }, cardinality: 'one' },
      },
    }) as never);
    doc = replaceFeature(doc, 'f5', (f) => ({ ...f, profiles: [{ sketchId: 'f2', outer: ['e1'], holes: [] }] }) as never);
    const flat = findCycles(buildGraph(doc)).flat();
    expect(flat).toEqual(expect.arrayContaining([featureNode('f2'), featureNode('f5'), featureNode('f6')]));
  });

  it('a missing parameter is reported as an issue, not a crash', () => {
    const g = buildGraph(setParamExpr(sampleDocument(), 'depth2', 'depht * 2'));
    expect(g.issues.some((i) => i.code === 'UNKNOWN_IDENTIFIER' && i.node === paramNode('pD2'))).toBe(true);
  });

  it('topological order puts dependencies first and is deterministic', () => {
    const g = buildGraph(sampleDocument());
    const order = topologicalOrder(g, new Set());
    const pos = (n: string) => order.indexOf(n);
    expect(pos(paramNode('pH'))).toBeLessThan(pos(paramNode('pFR')));
    expect(pos(paramNode('pFR'))).toBeLessThan(pos(featureNode('f3')));
    expect(pos(featureNode('f2'))).toBeLessThan(pos(featureNode('f3')));
    expect(order).toHaveLength(g.nodes.length);
    expect(topologicalOrder(g, new Set())).toEqual(order);
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, featureNode, findCycles, paramNode, topologicalOrder, dirtyClosure } from '../src/graph.ts';
import { sampleDocument, setParamExpr, replaceFeature } from '../src/fixtures.ts';
import type { ModelDocument } from '../src/schema.ts';

test('parameter and feature edges follow the expressions and references', () => {
  const g = buildGraph(sampleDocument());
  assert.ok(g.deps.get(paramNode('pFR'))!.has(paramNode('pH')), 'fillet_radius reads height');
  assert.ok(g.deps.get(paramNode('pFR'))!.has(paramNode('pD')), 'fillet_radius reads depth');
  assert.ok(g.deps.get(featureNode('f3'))!.has(paramNode('pFR')), 'fillet f3 reads fillet_radius');
  assert.ok(g.deps.get(featureNode('f3'))!.has(featureNode('f2')), 'fillet f3 reads body f2 (body chain)');
  assert.ok(g.deps.get(featureNode('f6'))!.has(featureNode('f5')), 'chamfer f6 reads body f5');
  assert.equal(findCycles(g).length, 0);
  assert.deepEqual(g.issues, []);
});

test('an independent body is not a dependency of another body', () => {
  const g = buildGraph(sampleDocument());
  assert.ok(!g.deps.get(featureNode('f3'))!.has(featureNode('f5')));
  assert.ok(!g.deps.get(featureNode('f2'))!.has(featureNode('f6')));
});

test('dirty closure contains a node and everything downstream of it, and nothing else', () => {
  const g = buildGraph(sampleDocument());
  const dirty = dirtyClosure(g, [paramNode('pD2')]);
  assert.ok(dirty.has(featureNode('f5')));
  assert.ok(dirty.has(featureNode('f6')));
  assert.ok(!dirty.has(featureNode('f2')));
  assert.ok(!dirty.has(featureNode('f3')));
  assert.ok(!dirty.has(paramNode('pD')));
});

test('a parameter cycle is detected and names both parameters', () => {
  const doc = setParamExpr(setParamExpr(sampleDocument(), 'chamfer', 'fillet_radius * 2'), 'fillet_radius', 'chamfer + 0 mm');
  const cycles = findCycles(buildGraph(doc));
  assert.equal(cycles.length, 1);
  const names = cycles[0]!.map((n) => n);
  assert.ok(names.includes(paramNode('pC')) && names.includes(paramNode('pFR')), `cycle was ${names.join(',')}`);
});

test('a cycle through feature references is detected', () => {
  // f2 (extrude) reads a face of f6, f6 is a chamfer of f5, and f5's profile is sketch s1 whose
  // reference is f2. Following the references forms f2 -> f6 -> f5 -> f2.
  let doc: ModelDocument = sampleDocument();
  doc = replaceFeature(doc, 'f2', (f) => ({
    ...f,
    kind: 'extrude',
    extent: { kind: 'toFace', face: { featureId: 'f6', type: 'face', key: 'x', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 0] }, cardinality: 'one' } },
  } as never));
  doc = replaceFeature(doc, 'f5', (f) => ({ ...f, profiles: [{ sketchId: 'f2', regionKey: 'outer' }] } as never));
  const cycles = findCycles(buildGraph(doc));
  const flat = cycles.flat();
  assert.ok(flat.includes(featureNode('f2')) && flat.includes(featureNode('f5')) && flat.includes(featureNode('f6')), `cycle nodes ${flat}`);
});

test('a missing parameter is reported as an issue, not a crash', () => {
  const doc = setParamExpr(sampleDocument(), 'depth2', 'depht * 2');
  const g = buildGraph(doc);
  assert.ok(g.issues.some((i) => i.code === 'UNKNOWN_IDENTIFIER' && i.node === paramNode('pD2')));
});

test('topological order puts dependencies first and respects document order for ties', () => {
  const g = buildGraph(sampleDocument());
  const order = topologicalOrder(g, new Set());
  const pos = (n: string) => order.indexOf(n);
  assert.ok(pos(paramNode('pH')) < pos(paramNode('pFR')));
  assert.ok(pos(paramNode('pFR')) < pos(featureNode('f3')));
  assert.ok(pos(featureNode('f2')) < pos(featureNode('f3')));
  assert.equal(order.length, g.nodes.length);
  assert.deepEqual(topologicalOrder(g, new Set()), order, 'deterministic');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeKernel, type KernelResult } from '../src/kernel.ts';
import { fingerprintScore, resolveRef, splitKey, edgeKeyFromFaces, generatedFromEdgeKey, fnv1a, type TrackedShape } from '../src/provenance.ts';
import type { Fingerprint, TopoRef } from '../src/schema.ts';

const fp = (centroid: [number, number, number], area: number, axis: [number, number, number] = [0, 0, 1]): Fingerprint => ({
  type: 'face',
  geom: 'plane',
  area,
  centroid,
  axis,
});

const ref = (key: string, f: Fingerprint, cardinality: 'one' | 'many' = 'one'): TopoRef => ({ featureId: 'f2', type: 'face', key, fingerprint: f, cardinality });

function shape(items: [string, Fingerprint][], aliases: [string, number][] = []): TrackedShape {
  return {
    items: items.map(([key, f], index) => ({ kind: 'face', index, key, fingerprint: f })),
    aliases: new Map(aliases),
  };
}

test('exact key resolves to one target', () => {
  const s = shape([['f2/cap:top', fp([0, 0, 10], 100)], ['f2/cap:bottom', fp([0, 0, 0], 100, [0, 0, -1])]]);
  const r = resolveRef(ref('f2/cap:top', fp([0, 0, 10], 100)), s);
  assert.deepEqual(r, { state: 'resolved', targets: [0], method: 'key' });
});

test('a split face is ambiguous for a single reference and resolved for a set reference', () => {
  const s = shape([[splitKey('f2/lat:e1', 0), fp([0, 0, 5], 50)], [splitKey('f2/lat:e1', 1), fp([0, 0, 15], 50)]]);
  const single = resolveRef(ref('f2/lat:e1', fp([0, 0, 10], 100)), s);
  assert.equal(single.state, 'ambiguous');
  assert.equal((single as unknown as { reason: string }).reason, 'split');
  assert.deepEqual((single as unknown as { candidates: number[] }).candidates, [0, 1]);
  const many = resolveRef(ref('f2/lat:e1', fp([0, 0, 10], 100), 'many'), s);
  assert.deepEqual(many, { state: 'resolved', targets: [0, 1], method: 'family' });
});

test('a merged face resolves its alias keys to the surviving face', () => {
  // Faces f2/lat:e1 and f2/lat:e2 were unified into one face. The primary key is the smaller one.
  const s = shape([['f2/lat:e1', fp([0, 0, 5], 200)]], [['f2/lat:e2', 0]]);
  const r = resolveRef(ref('f2/lat:e2', fp([0, 0, 5], 100)), s);
  assert.deepEqual(r, { state: 'resolved', targets: [0], method: 'alias' });
});

test('a lost key falls back to the fingerprint, and a close match is accepted', () => {
  // The sketch entity was re-created with a new id, so the key is gone. Geometry is nearly unchanged.
  const s = shape([['f2/lat:e9', fp([0, 0, 5.2], 99.5)], ['f2/cap:top', fp([0, 0, 10], 100)]]);
  const r = resolveRef(ref('f2/lat:e1', fp([0, 0, 5], 100)), s);
  assert.equal(r.state, 'resolved');
  assert.equal((r as unknown as { method: string }).method, 'fingerprint');
  assert.deepEqual((r as unknown as { targets: number[] }).targets, [0]);
});

test('two equally good fingerprints are ambiguous, never guessed', () => {
  const s = shape([['x/a', fp([0, 0, 5], 100)], ['x/b', fp([0, 0, 5], 100)]]);
  const r = resolveRef(ref('gone', fp([0, 0, 5], 100)), s);
  assert.equal(r.state, 'ambiguous');
  assert.equal((r as unknown as { reason: string }).reason, 'fingerprint-tie');
});

test('no match at all is lost', () => {
  const s = shape([['x/a', { type: 'face', geom: 'cylinder', centroid: [0, 0, 0], area: 10 }]]);
  const r = resolveRef(ref('gone', fp([50, 50, 50], 100)), s);
  assert.deepEqual(r, { state: 'lost', reason: 'no-fingerprint-match' });
});

test('a geometry class change scores zero even at the same place', () => {
  const cyl: Fingerprint = { type: 'face', geom: 'cylinder', centroid: [0, 0, 5], area: 100, axis: [0, 0, 1] };
  assert.equal(fingerprintScore(fp([0, 0, 5], 100), cyl), 0);
  assert.ok(fingerprintScore(fp([0, 0, 5], 100), fp([0, 0, 5], 100)) > 0.999);
});

test('key helpers are deterministic and order-independent for edges', () => {
  assert.equal(edgeKeyFromFaces('f2/lat:e1', 'f2/cap:top'), edgeKeyFromFaces('f2/cap:top', 'f2/lat:e1'));
  assert.equal(generatedFromEdgeKey('f3', 'a&b'), 'f3/gen:(a&b)');
  const long = 'x'.repeat(200);
  assert.match(generatedFromEdgeKey('f3', long), /^f3\/gen@[0-9a-f]{8}$/);
  assert.equal(fnv1a('abc'), fnv1a('abc'));
});

// ---------- kernel history (fake kernel) ----------

test('fake kernel: fillet reports modified faces, a generated face from the edge, and same for the rest', async () => {
  const k = new FakeKernel();
  const box = await k.run({ op: 'extrudeRect', width: 40, height: 20, depth: 10, sideOrigins: ['a', 'b', 'c', 'd'] }, []);
  const edge = box.edges.findIndex((e) => e.faces && e.faces.includes(1) && e.faces.includes(2));
  const res: KernelResult = await k.run({ op: 'fillet', radius: 2, edges: [{ input: 0, kind: 'edge', index: edge }] }, [box.shape]);
  const generated = res.history.filter((h) => h.relation === 'generated');
  assert.equal(generated.length, 1);
  assert.deepEqual(generated[0]!.from, { input: 0, kind: 'edge', index: edge });
  const modifiedFaces = res.history.filter((h) => h.relation === 'modified').map((h) => h.from.index).sort();
  assert.deepEqual(modifiedFaces, [1, 2]);
  assert.equal(res.history.filter((h) => h.relation === 'same').length, 4 + 11, 'unchanged faces and edges are reported as same');
});

test('fake kernel: a merge maps both input faces to one output face', async () => {
  const k = new FakeKernel();
  const box = await k.run({ op: 'extrudeRect', width: 40, height: 20, depth: 10, sideOrigins: ['a', 'b', 'c', 'd'] }, []);
  const res = await k.run({ op: 'unifyFaces', a: 2, b: 4 }, [box.shape]);
  const targets = res.history.filter((h) => h.relation === 'modified').map((h) => h.to[0]!.index);
  assert.equal(new Set(targets).size, 1, 'both faces point at one output face');
  assert.equal(res.faces.length, 5);
});

test('fake kernel: a split maps one input face to two output faces', async () => {
  const k = new FakeKernel();
  const box = await k.run({ op: 'extrudeRect', width: 40, height: 20, depth: 10, sideOrigins: ['a', 'b', 'c', 'd'] }, []);
  const res = await k.run({ op: 'splitFace', face: 0 }, [box.shape]);
  const split = res.history.find((h) => h.relation === 'modified' && h.from.index === 0)!;
  assert.equal(split.to.length, 2);
  assert.equal(res.faces.length, 7);
});

test('fake kernel: an impossible fillet fails with FAILED_OPERATION and does not register a result', async () => {
  const k = new FakeKernel();
  const box = await k.run({ op: 'extrudeRect', width: 40, height: 20, depth: 10, sideOrigins: ['a', 'b', 'c', 'd'] }, []);
  await assert.rejects(
    () => k.run({ op: 'fillet', radius: 6, edges: [{ input: 0, kind: 'edge', index: 0 }] }, [box.shape]),
    (e: { code?: string }) => e.code === 'FAILED_OPERATION',
  );
  assert.equal(k.liveTokens(), 1, 'only the box is live');
});

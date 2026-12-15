import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Regenerator, type RegenResult } from '../src/regen.ts';
import { FakeKernel } from '../src/kernel.ts';
import { sampleDocument, replaceFeature, setParamExpr } from '../src/fixtures.ts';
import type { ModelDocument } from '../src/schema.ts';

/** Runs a regeneration and returns the current result plus the kernel operations it caused. */
async function step(r: Regenerator, k: FakeKernel, doc: ModelDocument, gen: number, configurationId?: string) {
  const before = k.calls.length;
  const run = await r.regenerate(doc, { generation: gen, configurationId });
  return { run, current: run.current, ops: k.calls.slice(before) };
}

function fresh(opts: { delayMs?: number } = {}) {
  const kernel = new FakeKernel(opts);
  return { kernel, regen: new Regenerator(kernel) };
}

test('first run builds both bodies with provenance keys and records kernel calls', async () => {
  const { kernel, regen } = fresh();
  const { current, ops } = await step(regen, kernel, sampleDocument(), 1);
  assert.equal(current.status, 'ok');
  assert.deepEqual(ops, ['extrudeRect', 'fillet', 'extrudeRect', 'chamfer']);
  assert.deepEqual([...current.bodies.keys()].sort(), ['f2', 'f5']);
  const f2 = current.bodies.get('f2')!.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
  assert.ok(f2.includes('f2/lat:e1'), 'extrude side face keyed by sketch entity');
  assert.ok(f2.includes('f3/gen:(f2/cap:top&f2/lat:e1)'), 'fillet face keyed by the edge it came from');
});

test('an unchanged document costs nothing: every feature is reused', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await step(regen, kernel, doc, 1);
  const again = await step(regen, kernel, doc, 2);
  assert.equal(again.current.status, 'ok');
  assert.deepEqual(again.ops, []);
  assert.equal(again.current.stats.kernelCalls, 0);
  assert.equal(again.current.stats.dirty, 0);
});

test('changing the chamfer recomputes only the chamfer', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await step(regen, kernel, doc, 1);
  const { current, ops } = await step(regen, kernel, setParamExpr(doc, 'chamfer', '2 mm'), 2);
  assert.equal(current.status, 'ok');
  assert.deepEqual(ops, ['chamfer']);
  assert.equal(current.stats.evaluated, 1, 'one feature evaluated');
});

test('changing depth2 recomputes body B (extrude and chamfer) and leaves body A alone', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await step(regen, kernel, doc, 1);
  const { ops } = await step(regen, kernel, setParamExpr(doc, 'depth2', '14 mm'), 2);
  assert.deepEqual(ops, ['extrudeRect', 'chamfer']);
});

test('changing depth recomputes body A (extrude, then the fillet that reads fillet_radius)', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await step(regen, kernel, doc, 1);
  const { ops } = await step(regen, kernel, setParamExpr(doc, 'depth', '12 mm'), 2);
  assert.deepEqual(ops, ['extrudeRect', 'fillet']);
});

test('renaming a feature does not recompute it', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await step(regen, kernel, doc, 1);
  const renamed = replaceFeature(doc, 'f5', (f) => ({ ...f, name: 'Body B base' }));
  const { ops, current } = await step(regen, kernel, renamed, 2);
  assert.deepEqual(ops, []);
  assert.equal(current.status, 'ok');
});

test('undo returns to a cached result with no kernel work (content addressing)', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await step(regen, kernel, doc, 1);
  await step(regen, kernel, setParamExpr(doc, 'depth2', '14 mm'), 2);
  const back = await step(regen, kernel, doc, 3);
  assert.equal(back.current.status, 'ok');
  assert.deepEqual(back.ops, [], 'the earlier results are still cached');
  assert.ok(back.current.stats.reused >= 2);
});

test('a configuration override is applied, and switching back is free', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await step(regen, kernel, doc, 1);
  const thin = await step(regen, kernel, doc, 2, 'thin');
  assert.equal(thin.current.status, 'ok');
  assert.equal(thin.current.paramValues.get('depth')!.kind, 'num');
  assert.equal((thin.current.paramValues.get('depth') as { value: number }).value, 4);
  assert.ok(thin.ops.includes('extrudeRect'), 'thin config recomputes body A');
  const back = await step(regen, kernel, doc, 3, 'default');
  assert.deepEqual(back.ops, []);
});

test('a failing fillet keeps the last valid viewport and blocks nothing it does not depend on', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  const good = await regen.regenerate(doc, { generation: 1 });
  assert.equal(good.current.status, 'ok');

  // 2 * 6 mm is larger than the 10 mm minimum dimension of body A, so the kernel rejects the fillet.
  const bad = setParamExpr(doc, 'fillet_radius', '6 mm');
  const failed = await regen.regenerate(bad, { generation: 2 });
  const cur: RegenResult = failed.current;
  assert.equal(cur.status, 'failed');
  const f3 = cur.features.get('f3')!;
  assert.equal(f3.state, 'error');
  assert.equal((f3 as { code: string }).code, 'KERNEL_FAILED');
  assert.ok(!cur.bodies.has('f2'), 'the failed body is not published');
  assert.ok(cur.bodies.has('f5'), 'the unaffected body B is published');
  assert.equal(cur.features.get('f6')!.state, 'ok');

  // The viewport is the last valid result, which still has body A.
  assert.ok(failed.viewport !== null && failed.viewport.generation === 1, 'viewport is still generation 1');
  assert.ok(failed.viewport!.bodies.has('f2'));
});

test('a feature that depends on a failed feature is blocked, and recovers when the input is fixed', async () => {
  const { regen } = fresh();
  let doc = sampleDocument();
  // Add a chamfer on body A after the fillet. Its input is the last writer of body A, which is f3.
  doc = {
    ...doc,
    features: [
      ...doc.features,
      { id: 'f7', name: 'Chamfer 2', kind: 'chamfer', suppressed: false, target: 'f2', edges: [], distance: { expr: 'chamfer' } },
    ],
  };
  await regen.regenerate(doc, { generation: 1 });
  const bad = setParamExpr(doc, 'fillet_radius', '6 mm');
  const failed = await regen.regenerate(bad, { generation: 2 });
  assert.equal(failed.current.features.get('f7')!.state, 'blocked');

  const fixed = await regen.regenerate(doc, { generation: 3 });
  assert.equal(fixed.current.status, 'ok');
  assert.equal(fixed.current.features.get('f7')!.state, 'ok');
});

test('fixing the input again is served from the cache, with no kernel work', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await step(regen, kernel, doc, 1);
  await step(regen, kernel, setParamExpr(doc, 'fillet_radius', '6 mm'), 2);
  const fixed = await step(regen, kernel, doc, 3);
  assert.equal(fixed.current.status, 'ok');
  assert.deepEqual(fixed.ops, [], 'the earlier fillet result is in the cache');
});

test('a parameter cycle is detected, reported, and the features that read it are blocked', async () => {
  const { kernel, regen } = fresh();
  const doc = sampleDocument();
  await regen.regenerate(doc, { generation: 1 });
  const cyclic = setParamExpr(setParamExpr(doc, 'chamfer', 'fillet_radius * 2'), 'fillet_radius', 'chamfer + 0 mm');
  const run = await regen.regenerate(cyclic, { generation: 2 });
  assert.equal(run.current.status, 'failed');
  assert.equal(run.current.cycles.length, 1);
  assert.match(run.current.paramIssues.get('pC') ?? '', /cycle/);
  assert.equal(run.current.features.get('f3')!.state, 'blocked');
  assert.equal(run.current.features.get('f6')!.state, 'blocked');
  assert.equal(run.current.features.get('f5')!.state, 'ok', 'body B does not read the cycle');
});

test('a feature-level cycle marks every feature on it as cycle', async () => {
  const { regen } = fresh();
  let doc = sampleDocument();
  doc = replaceFeature(doc, 'f2', (f) => ({
    ...f,
    extent: { kind: 'toFace', face: { featureId: 'f6', type: 'face', key: 'x', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 0] }, cardinality: 'one' } },
  } as never));
  doc = replaceFeature(doc, 'f5', (f) => ({ ...f, profiles: [{ sketchId: 'f2', regionKey: 'outer' }] } as never));
  const run = await regen.regenerate(doc, { generation: 1 });
  assert.equal(run.current.status, 'failed');
  for (const id of ['f2', 'f5', 'f6']) assert.equal(run.current.features.get(id)!.state, 'cycle', id);
});

test('a superseded run stops at the next kernel call and commits nothing', async () => {
  const { kernel, regen } = fresh({ delayMs: 1 });
  const doc = sampleDocument();
  let allowed = 1;
  const run1 = await regen.regenerate(doc, { generation: 1, isCurrent: () => allowed-- > 0 });
  assert.equal(run1.current.status, 'superseded');
  assert.equal(kernel.calls.length, 1, 'only the call that was already allowed ran');

  // The next run still sees every node as dirty, because nothing was committed.
  const run2 = await regen.regenerate(doc, { generation: 2 });
  assert.equal(run2.current.status, 'ok');
  assert.ok(run2.current.stats.dirty > 0);
  assert.ok(run2.current.stats.kernelCalls < 4, 'the first kernel result is reused from the cache');
});

test('unknown feature kinds are reported as unsupported and do not stop the rest of the tree', async () => {
  const { regen } = fresh();
  const doc = {
    ...sampleDocument(),
    features: [...sampleDocument().features, { id: 'x9', name: 'Loft 9', kind: 'unknown' as const, originalKind: 'loft', suppressed: false, raw: {} }],
  } as ModelDocument;
  const run = await regen.regenerate(doc, { generation: 1 });
  assert.equal(run.current.features.get('x9')!.state, 'unsupported');
  assert.equal(run.current.features.get('f6')!.state, 'ok');
});

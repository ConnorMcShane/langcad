// P0-08 probe: cost of the document-side orchestration (graph build, parameter evaluation,
// hashing, dirty marking, cache lookups) with a zero-latency fake kernel. This is the work
// that would run on the main thread if the orchestrator is not moved into a worker.
// Kernel time is excluded on purpose: it is measured by P0-01 and P0-03.
import { Regenerator } from '../src/regen.ts';
import { FakeKernel } from '../src/kernel.ts';
import { sampleDocument } from '../src/fixtures.ts';
import type { ModelDocument, Feature, Parameter } from '../src/schema.ts';

function bigDocument(bodies: number): ModelDocument {
  const base = sampleDocument({ fillet: false, chamfer: false });
  const params: Parameter[] = [...base.parameters];
  const features: Feature[] = [];
  for (let i = 0; i < bodies; i++) {
    const s = base.features[0] as Extract<Feature, { kind: 'sketch' }>;
    const sketchId = `s${i}`;
    const pfx = `b${i}`;
    params.push({ id: `${pfx}d`, name: `${pfx}_depth`, kind: 'length', expr: `${5 + (i % 7)} mm`, scope: { kind: 'global' } });
    features.push({ ...s, id: sketchId, name: `Sketch ${i}`, entities: s.entities.map((e) => ({ ...e, id: `${pfx}_${e.id}` } as never)), constraints: s.constraints.map((c) => ({ ...c, id: `${pfx}_${c.id}`, constraint: { ...(c.constraint as object), a: undefined, b: undefined, value: { expr: '20 mm' } } } as never)) } as Feature);
    features.push({ id: `${pfx}x`, name: `Extrude ${i}`, kind: 'extrude', suppressed: false, profiles: [{ sketchId, regionKey: 'outer' }], extent: { kind: 'blind', distance: { expr: `${pfx}_depth` } }, operation: 'newBody' });
  }
  return { ...base, parameters: params, features, bodies: [], configurations: [{ id: 'default', name: 'Default', parameterOverrides: {}, suppressionOverrides: {} }] };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
for (const bodies of [10, 100]) {
  const doc = bigDocument(bodies);
  const kernel = new FakeKernel();
  const regen = new Regenerator(kernel);
  const t0 = performance.now();
  const first = await regen.regenerate(doc, { generation: 1 });
  const firstMs = performance.now() - t0;
  const noChange: number[] = [];
  const oneParam: number[] = [];
  let gen = 2;
  for (let r = 0; r < 7; r++) {
    const a = performance.now();
    const again = await regen.regenerate(doc, { generation: gen++ });
    noChange.push(performance.now() - a);
    if (r === 0) console.log(`  no-change run: dirty=${again.current.stats.dirty} reused=${again.current.stats.reused} kernelCalls=${again.current.stats.kernelCalls}`);
  }
  for (let r = 0; r < 7; r++) {
    const changed: ModelDocument = { ...doc, parameters: doc.parameters.map((p) => (p.name === 'b0_depth' ? { ...p, expr: `${6 + r} mm` } : p)) };
    const a = performance.now();
    const run = await regen.regenerate(changed, { generation: gen++ });
    oneParam.push(performance.now() - a);
    if (r === 0) console.log(`  one-param run: dirty=${run.current.stats.dirty} evaluated=${run.current.stats.evaluated} kernelCalls=${run.current.stats.kernelCalls}`);
  }
  console.log(`features=${doc.features.length} params=${doc.parameters.length} status=${first.current.status} firstRunMs=${firstMs.toFixed(1)} (kernel calls ${kernel.calls.length})`);
  console.log(`  median no-change regen ms=${median(noChange).toFixed(2)}  median one-parameter regen ms=${median(oneParam).toFixed(2)}`);
}

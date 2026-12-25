import { describe, expect, it } from 'vitest';
import { Regenerator, type RegenResult } from '../src/regen';
import { throughAllDistance } from '../src/regen/extrude-revolve';
import { FakeKernel } from '../src/testing/fake-kernel';
import { FakeSolver } from '../src/testing/fake-solver';
import { replaceFeature, sampleDocument } from '../src/testing/fixtures';
import type { KernelOp, KernelResult, ShapeToken } from '../src/contracts/kernel';
import type { Feature, ModelDocument, SketchFeature } from '@cad/language';
import { addFeature } from '../src/edit/commands';

/** Records every kernel operation with its arguments, so tests can check the geometry requests. */
class SpyKernel extends FakeKernel {
  readonly ops: KernelOp[] = [];
  override async run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult> {
    this.ops.push(op);
    return super.run(op, inputs, options);
  }
}

function setup() {
  const kernel = new SpyKernel();
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  return { kernel, regen };
}

function withExtrude(doc: ModelDocument, id: string, change: (f: Feature) => Feature): ModelDocument {
  return replaceFeature(doc, id, change);
}

function stateOf(run: RegenResult, id: string) {
  return run.features.get(id);
}

describe('extrude: direction and extent arithmetic', () => {
  const cases: [string, Record<string, unknown>, [number, number | null]][] = [
    ['one side', { direction: { kind: 'oneSide', flip: false } }, [0, 10]],
    ['one side, flipped', { direction: { kind: 'oneSide', flip: true } }, [-10, 0]],
    ['symmetric', { direction: { kind: 'symmetric' } }, [-5, 5]],
    ['two sided', { direction: { kind: 'twoSided', flip: false }, extent: { kind: 'blind', distance: { expr: 'depth' }, distance2: { expr: '4 mm' } } }, [-4, 10]],
    ['two sided, flipped', { direction: { kind: 'twoSided', flip: true }, extent: { kind: 'blind', distance: { expr: 'depth' }, distance2: { expr: '4 mm' } } }, [-10, 4]],
  ];
  for (const [name, patch, [from, to]] of cases) {
    it(`${name} gives the kernel the range [${from}, ${to ?? 'unbounded'}]`, async () => {
      const { kernel, regen } = setup();
      const doc = withExtrude(sampleDocument(), 'f2', (f) => ({ ...f, ...patch }) as Feature);
      const run = await regen.regenerate(doc, { generation: 1 });
      expect(stateOf(run.current, 'f2')).toEqual({ state: 'ok' });
      const op = kernel.ops.find((o) => o.op === 'extrude') as Extract<KernelOp, { op: 'extrude' }>;
      expect([op.from, op.to]).toEqual([from, to]);
    });
  }

  it('through all on a new body is refused: there is no body to measure', async () => {
    const { kernel, regen } = setup();
    const doc = withExtrude(sampleDocument(), 'f2', (f) => ({ ...f, extent: { kind: 'throughAll' } }) as Feature);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f2')).toMatchObject({ state: 'error', code: 'NO_TARGET_BODY' });
    // Only the other body's single sweep reaches the kernel.
    expect(kernel.ops.filter((o) => o.op === 'extrude')).toHaveLength(1);
  });

  it('through all measures the target body: the distance is its farthest corner plus 1 mm, never a fixed number', async () => {
    const { kernel, regen } = setup();
    const base = await regen.regenerate(sampleDocument(), { generation: 1 });
    const target = base.current.bodies.get('f2')!;
    const doc = withExtrude(sampleDocument(), 'f5', (f) => ({ ...f, operation: 'cut', target: 'f2', extent: { kind: 'throughAll' } }) as Feature);
    const run = await regen.regenerate(doc, { generation: 2 });
    expect(stateOf(run.current, 'f5')).toEqual({ state: 'ok' });
    const op = kernel.ops.filter((o) => o.op === 'extrude').at(-1) as Extract<KernelOp, { op: 'extrude' }>;
    expect(op.from).toBe(0);
    expect(op.to).toBe(throughAllDistance(op.frame, target.bounds));
    expect(op.to).toBeLessThan(1000);
  });

  it('a distance with the wrong dimension is a unit error that points at the expression', async () => {
    const { regen } = setup();
    const doc = withExtrude(sampleDocument(), 'f2', (f) => ({ ...f, extent: { kind: 'blind', distance: { expr: 'depth * 1 deg' } } }) as Feature);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f2')).toMatchObject({ state: 'error', code: 'UNIT_MISMATCH', span: { start: 0, end: 'depth * 1 deg'.length } });
  });
});

describe('features: creation and body operations', () => {
  it('a join extrude fuses into the target body, which keeps its id, and the tool body is gone', async () => {
    const { kernel, regen } = setup();
    let doc = sampleDocument();
    doc = addFeature(doc, {
      id: 'f8',
      name: 'Join',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 's4', outer: ['q1', 'q2', 'q3', 'q4'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: '3 mm' } },
      operation: 'join',
      target: 'f5',
    });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f8')).toEqual({ state: 'ok' });
    expect(kernel.ops.map((o) => o.op)).toEqual(expect.arrayContaining(['extrude', 'boolean']));
    expect(run.current.bodies.has('f5')).toBe(true);
    expect(run.current.bodies.has('f8')).toBe(false);
  });

  it('a revolve about a sketch line creates a body with the revolve angle as a kernel request', async () => {
    const { kernel, regen } = setup();
    let doc = sampleDocument();
    doc = addFeature(doc, {
      id: 'f8',
      name: 'Spin',
      kind: 'revolve',
      suppressed: false,
      profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }],
      axis: { kind: 'sketchLine', sketchId: 's1', lineId: 'e1' },
      angle: { expr: '90 deg' },
      operation: 'newBody',
    });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f8')).toEqual({ state: 'ok' });
    const op = kernel.ops.find((o) => o.op === 'revolve') as Extract<KernelOp, { op: 'revolve' }>;
    expect(op.angle).toBeCloseTo(Math.PI / 2, 12);
    expect(op.axisDir).toEqual([1, 0, 0]);
    expect(run.current.bodies.has('f8')).toBe(true);
  });

  it('a revolve whose axis belongs to another sketch is refused', async () => {
    const { regen } = setup();
    let doc = sampleDocument();
    doc = addFeature(doc, {
      id: 'f8',
      name: 'Spin',
      kind: 'revolve',
      suppressed: false,
      profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }],
      axis: { kind: 'sketchLine', sketchId: 's4', lineId: 'q1' },
      angle: { expr: '90 deg' },
      operation: 'newBody',
    });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f8')).toMatchObject({ state: 'error', code: 'AXIS_SKETCH' });
  });

  it('a boolean union writes the target body and consumes the tool body', async () => {
    const { kernel, regen } = setup();
    let doc = sampleDocument();
    doc = addFeature(doc, { id: 'f8', name: 'Union', kind: 'boolean', suppressed: false, op: 'union', target: 'f2', tools: ['f5'] });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f8')).toEqual({ state: 'ok' });
    const op = kernel.ops.find((o) => o.op === 'boolean') as Extract<KernelOp, { op: 'boolean' }>;
    expect(op.kind).toBe('fuse');
    expect(run.current.bodies.has('f2')).toBe(true);
    expect(run.current.bodies.has('f5')).toBe(false);
  });

  it('a shell removes the open face and offsets the rest, through the face key', async () => {
    const { kernel, regen } = setup();
    let doc = sampleDocument();
    doc = addFeature(doc, {
      id: 'f8',
      name: 'Shell',
      kind: 'shell',
      suppressed: false,
      target: 'f2',
      openFaces: [{ featureId: 'f2', type: 'face', key: 'f2/cap:top', fingerprint: { type: 'face', geom: 'plane', area: 800, centroid: [20, 10, 10], axis: [0, 0, 1] }, cardinality: 'one' }],
      thickness: { expr: '1 mm' },
      direction: 'inward',
    });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f8')).toEqual({ state: 'ok' });
    const op = kernel.ops.find((o) => o.op === 'shell') as Extract<KernelOp, { op: 'shell' }>;
    expect(op).not.toHaveProperty('inward');
    expect(op.openFaces).toEqual([{ input: 0, kind: 'face', index: 1 }]);
  });

  it('an outward shell is reported as unsupported, and the kernel is never asked for it', async () => {
    const { kernel, regen } = setup();
    const doc = addFeature(sampleDocument(), {
      id: 'f8',
      name: 'Shell',
      kind: 'shell',
      suppressed: false,
      target: 'f2',
      openFaces: [{ featureId: 'f2', type: 'face', key: 'f2/cap:top', fingerprint: { type: 'face', geom: 'plane', area: 800, centroid: [20, 10, 10], axis: [0, 0, 1] }, cardinality: 'one' }],
      thickness: { expr: '1 mm' },
      direction: 'outward',
    });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f8')).toEqual({ state: 'unsupported', kind: 'outward shell' });
    expect(kernel.ops.some((o) => o.op === 'shell')).toBe(false);
    expect(run.current.status).toBe('failed');
  });
});

describe('features: failures are reported, never guessed', () => {
  it('an edge reference with no key and no fingerprint match is a lost reference, and the kernel is not called', async () => {
    const { kernel, regen } = setup();
    const doc = replaceFeature(sampleDocument(), 'f3', (f) => ({
      ...f,
      edges: [{ featureId: 'f2', type: 'edge', key: 'f2/cap:top&f2/lat:gone', fingerprint: { type: 'edge', geom: 'line', length: 999, centroid: [500, 500, 500] }, cardinality: 'one' }],
    }) as Feature);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f3')).toEqual({ state: 'referenceIssue', issues: [{ ref: 'f2/cap:top&f2/lat:gone', state: 'lost' }] });
    expect(kernel.ops.some((o) => o.op === 'fillet')).toBe(false);
    expect(run.current.bodies.has('f2')).toBe(false);
  });

  it('a sketch with conflicting constraints reports them by id, and blocks what uses it', async () => {
    const { regen } = setup();
    const sketch = sampleDocument().features.find((f) => f.id === 's1') as SketchFeature;
    const conflicting: SketchFeature = {
      ...sketch,
      constraints: [...sketch.constraints, { id: 'ec3', enabled: true, constraint: { kind: 'horizontalDistance', a: { entity: 'ep1', point: 'self' }, b: { entity: 'ep2', point: 'self' }, value: { expr: '50 mm' } } }],
    };
    const doc = replaceFeature(sampleDocument(), 's1', () => conflicting);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 's1')).toMatchObject({ state: 'error', code: 'SKETCH_CONFLICT', constraintIds: expect.arrayContaining(['ec3']) });
    expect(stateOf(run.current, 'f2')).toEqual({ state: 'blocked', because: ['f:s1'] });
  });

  it('an open profile is reported with its own code when the selection touches it', async () => {
    const { regen } = setup();
    const open: SketchFeature = {
      id: 'so',
      name: 'Open sketch',
      kind: 'sketch',
      suppressed: false,
      plane: { kind: 'origin', plane: 'XY' },
      entities: [
        { id: 'op1', kind: 'point', x: 0, y: 0 },
        { id: 'op2', kind: 'point', x: 40, y: 0 },
        { id: 'op3', kind: 'point', x: 40, y: 20 },
        { id: 'op4', kind: 'point', x: 0, y: 20 },
        { id: 'o1', kind: 'line', start: 'op1', end: 'op2' },
        { id: 'o2', kind: 'line', start: 'op2', end: 'op3' },
        { id: 'o3', kind: 'line', start: 'op3', end: 'op4' },
      ],
      constraints: [],
    };
    let doc = replaceFeature(sampleDocument(), 's1', () => open);
    doc = addFeature(doc, {
      id: 'f8',
      name: 'Extrude open',
      kind: 'extrude',
      suppressed: false,
      profiles: [{ sketchId: 'so', outer: ['o1', 'o2', 'o3'], holes: [] }],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: '2 mm' } },
      operation: 'newBody',
    });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f8')).toMatchObject({ state: 'error', code: 'OPEN_PROFILE' });
  });

  it('an extrude with nothing selected says so, and the kernel is not called', async () => {
    const { kernel, regen } = setup();
    const doc = withExtrude(sampleDocument(), 'f2', (f) => ({ ...f, profiles: [{ sketchId: 's1', outer: [], holes: [] }] }) as Feature);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f2')).toMatchObject({ state: 'error', code: 'NO_PROFILE' });
    expect(kernel.ops.filter((o) => o.op === 'extrude')).toHaveLength(1); // only body B's extrude ran
  });

  it('a kernel rejection of a shell keeps the feature in error, in plain words, without the kernel text', async () => {
    const { regen } = setup();
    let doc = sampleDocument();
    doc = addFeature(doc, {
      id: 'f8',
      name: 'Shell too thick',
      kind: 'shell',
      suppressed: false,
      target: 'f2',
      openFaces: [{ featureId: 'f2', type: 'face', key: 'f2/cap:top', fingerprint: { type: 'face', geom: 'plane', area: 800, centroid: [20, 10, 10], axis: [0, 0, 1] }, cardinality: 'one' }],
      thickness: { expr: '6 mm' },
      direction: 'inward',
    });
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(stateOf(run.current, 'f8')).toMatchObject({ state: 'error', code: 'KERNEL_FAILED' });
    // The kernel's own text is for developers: the user gets the plain sentence for its reason.
    expect(stateOf(run.current, 'f8')).toMatchObject({ message: expect.stringMatching(/^The shell could not be made\. /) });
    expect(stateOf(run.current, 'f8')).not.toMatchObject({ message: expect.stringContaining('shell of 6 mm') });
  });
});

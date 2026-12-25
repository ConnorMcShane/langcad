import { describe, expect, it } from 'vitest';
import { FakeKernel } from '../src/testing/fake-kernel';
import { edgeKeyFromFaces, type Fingerprint, type PlaneFrame, type TopoRef, type V3 } from '@cad/language';
import { indexOfShownKey, shownKeyOf } from '../src/display/keys';
import type { HistoryMapping, KernelResult, OutSubshape, ProfileRegion } from '../src/contracts/kernel';
import { fingerprintScore, generatedKey, resolveRef, splitKey, topoRefTo, trackShape, type TrackedShape } from '../src/provenance/provenance';

const XY: PlaneFrame = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };

/** The 40 x 20 rectangle used by the body fixtures, with creation labels e1..e4. */
export const RECT: ProfileRegion = {
  outer: [
    { kind: 'line', label: 'lat:e1', start: [0, 0], end: [40, 0] },
    { kind: 'line', label: 'lat:e2', start: [40, 0], end: [40, 20] },
    { kind: 'line', label: 'lat:e3', start: [40, 20], end: [0, 20] },
    { kind: 'line', label: 'lat:e4', start: [0, 20], end: [0, 0] },
  ],
  holes: [],
};

async function box(k: FakeKernel, depth = 10): Promise<KernelResult> {
  return k.run({ op: 'extrude', frame: XY, region: RECT, from: 0, to: depth }, []);
}

const fp = (centroid: [number, number, number], area: number, axis: [number, number, number] = [0, 0, 1]): Fingerprint => ({
  type: 'face',
  geom: 'plane',
  area,
  centroid,
  axis,
});

/** A kernel result built by hand, for tracking cases a fake kernel cannot produce. */
function hand(history: HistoryMapping[], faces: OutSubshape[], edges: OutSubshape[] = []): KernelResult {
  return { shape: 'hand', faces, edges, history, bounds: { min: [0, 0, 0], max: [1, 1, 1] } };
}

function face(index: number, f: Fingerprint, origin?: string): OutSubshape {
  return { kind: 'face', index, origin, fingerprint: { type: 'face', geom: 'plane', area: f.area, centroid: f.centroid as V3 } };
}

function edge(index: number, faces: [number, number]): OutSubshape {
  return { kind: 'edge', index, faces, fingerprint: { type: 'edge', geom: 'line', length: 1, centroid: [0, 0, 0] } };
}

const ref = (key: string, f: Fingerprint, cardinality: 'one' | 'many' = 'one'): TopoRef => ({ featureId: 'f2', type: 'face', key, fingerprint: f, cardinality });

function shape(items: [string, Fingerprint][], aliases: [string, number][] = []): TrackedShape {
  return {
    items: items.map(([key, f], index) => ({ kind: 'face', index, key, fingerprint: f, createdBy: 'f2' })),
    aliases: new Map(aliases),
  };
}

describe('provenance: two edges between the same two faces', () => {
  const arc = (index: number, x: number, key = 'd/lat:a&d/lat:b') => ({ kind: 'edge' as const, index, key, fingerprint: { type: 'edge' as const, geom: 'circle', length: 90, centroid: [x, 0, 16] as V3 }, createdBy: 'd' });
  const s: TrackedShape = { items: [arc(0, 9, 'd/lat:b&d/lat:c'), arc(1, 37.70412), arc(2, -37.70412)], aliases: new Map() };

  it('each has a display key of its own, which leads back to it', () => {
    const keys = [0, 1, 2].map((i) => shownKeyOf(s, 'edge', i)!);
    expect(new Set(keys).size).toBe(3);
    expect(keys.map((k) => indexOfShownKey(s, 'edge', k))).toEqual([0, 1, 2]);
    expect(indexOfShownKey(s, 'edge', `${keys[1]}#3`)).toBeUndefined();
  });

  it('a reference to one of them says where it is, and finds that one, also when the part has grown', () => {
    const ref = topoRefTo(s, 'edge', 2)!;
    expect(ref.query).toEqual({ kind: 'select', between: ['d/lat:a', 'd/lat:b'], near: [-37.7, 0, 16] });
    expect(resolveRef(ref, s)).toMatchObject({ state: 'resolved', targets: [2] });
    const grown: TrackedShape = { ...s, items: [arc(0, -37.7, 'd/lat:b&d/lat:c'), arc(1, -60), arc(2, 60)] };
    expect(resolveRef(ref, grown)).toMatchObject({ state: 'resolved', targets: [1] });
    expect(topoRefTo(s, 'edge', 0)).not.toHaveProperty('query');
  });
});

describe('provenance: resolver', () => {
  it('exact key resolves to one target', () => {
    const s = shape([['f2/cap:top', fp([0, 0, 10], 100)], ['f2/cap:bottom', fp([0, 0, 0], 100, [0, 0, -1])]]);
    expect(resolveRef(ref('f2/cap:top', fp([0, 0, 10], 100)), s)).toEqual({ state: 'resolved', targets: [0], method: 'key' });
  });

  it('a split face is ambiguous for a single reference and resolved for a set reference', () => {
    const s = shape([[splitKey('f2/lat:e1', 0), fp([0, 0, 5], 50)], [splitKey('f2/lat:e1', 1), fp([0, 0, 15], 50)]]);
    const single = resolveRef(ref('f2/lat:e1', fp([0, 0, 10], 100)), s);
    expect(single).toMatchObject({ state: 'ambiguous', reason: 'split', candidates: [0, 1] });
    expect(resolveRef(ref('f2/lat:e1', fp([0, 0, 10], 100), 'many'), s)).toEqual({ state: 'resolved', targets: [0, 1], method: 'family' });
  });

  it('a merged face resolves its alias keys to the surviving face', () => {
    const s = shape([['f2/lat:e1', fp([0, 0, 5], 200)]], [['f2/lat:e2', 0]]);
    expect(resolveRef(ref('f2/lat:e2', fp([0, 0, 5], 100)), s)).toEqual({ state: 'resolved', targets: [0], method: 'alias' });
  });

  it('a lost key falls back to the fingerprint, and a close match is accepted', () => {
    const s = shape([['f2/lat:e9', fp([0, 0, 5.2], 99.5)], ['f2/cap:top', fp([0, 0, 10], 100)]]);
    const r = resolveRef(ref('f2/lat:e1', fp([0, 0, 5], 100)), s);
    expect(r).toMatchObject({ state: 'resolved', method: 'fingerprint', targets: [0] });
  });

  it('two equally good fingerprints are ambiguous, never guessed', () => {
    const s = shape([['x/a', fp([0, 0, 5], 100)], ['x/b', fp([0, 0, 5], 100)]]);
    expect(resolveRef(ref('gone', fp([0, 0, 5], 100)), s)).toMatchObject({ state: 'ambiguous', reason: 'fingerprint-tie' });
  });

  it('no match at all is lost', () => {
    const s = shape([['x/a', { type: 'face', geom: 'cylinder', centroid: [0, 0, 0], area: 10 }]]);
    expect(resolveRef(ref('gone', fp([50, 50, 50], 100)), s)).toEqual({ state: 'lost', reason: 'no-fingerprint-match' });
  });

  it('a geometry class change scores zero even at the same place', () => {
    const cyl: Fingerprint = { type: 'face', geom: 'cylinder', centroid: [0, 0, 5], area: 100, axis: [0, 0, 1] };
    expect(fingerprintScore(fp([0, 0, 5], 100), cyl)).toBe(0);
    expect(fingerprintScore(fp([0, 0, 5], 100), fp([0, 0, 5], 100))).toBeGreaterThan(0.999);
  });

  it('key helpers are deterministic and order-independent for edges', () => {
    expect(edgeKeyFromFaces('f2/lat:e1', 'f2/cap:top')).toBe(edgeKeyFromFaces('f2/cap:top', 'f2/lat:e1'));
    expect(generatedKey('f3', 'a&b')).toBe('f3/gen:(a&b)');
    expect(generatedKey('f3', 'x'.repeat(200))).toMatch(/^f3\/gen@[0-9a-f]{32}$/);
  });
});

describe('provenance: fake kernel history', () => {
  it('fillet reports modified faces, a generated face from the edge, and same for the rest', async () => {
    const k = new FakeKernel();
    const b = await box(k);
    const edge = b.edges.findIndex((e) => e.faces && e.faces.includes(1) && e.faces.includes(2));
    const res: KernelResult = await k.run({ op: 'fillet', radius: 2, edges: [{ input: 0, kind: 'edge', index: edge }] }, [b.shape]);
    const generated = res.history.filter((h) => h.relation === 'generated');
    expect(generated).toHaveLength(1);
    expect(generated[0]!.from).toEqual({ input: 0, kind: 'edge', index: edge });
    expect(res.history.filter((h) => h.relation === 'modified').map((h) => h.from.index).sort()).toEqual([1, 2]);
    expect(res.history.filter((h) => h.relation === 'same')).toHaveLength(4 + 11);
  });

  it('unify keeps every face and maps each face to itself', async () => {
    const k = new FakeKernel();
    const b = await box(k);
    const res = await k.run({ op: 'unify' }, [b.shape]);
    expect(res.faces).toHaveLength(6);
    expect(res.history.filter((h) => h.relation === 'same')).toHaveLength(6);
    expect(res.bounds).toEqual({ min: [0, 0, 0], max: [40, 20, 10] });
  });

  it('a split maps one input face to two output faces, and the two halves get distinct keys', () => {
    const input = hand([{ relation: 'same', from: { input: 0, kind: 'face', index: 0 }, to: [{ kind: 'face', index: 0 }] }], [
      face(0, fp([0, 0, 0], 200), 'lat:e1'),
    ]);
    const base = trackShape('f2', input, []);
    const halves = hand(
      [{ relation: 'modified', from: { input: 0, kind: 'face', index: 0 }, to: [{ kind: 'face', index: 0 }, { kind: 'face', index: 1 }] }],
      [face(0, fp([0, 0, 0], 100)), face(1, fp([30, 0, 0], 100))],
    );
    const keys = trackShape('f3', halves, [base]).items.filter((i) => i.kind === 'face').map((i) => i.key);
    expect(new Set(keys).size).toBe(2);
    expect(keys.every((key) => key.startsWith('f2/lat:e1~'))).toBe(true);
  });

  it('one input face can carry several relations at once, and each is tracked', () => {
    const base = trackShape('f2', hand([], [face(0, fp([0, 0, 0], 100), 'lat:x'), face(1, fp([0, 0, 10], 50), 'lat:y')]), []);
    const res = hand(
      [
        { relation: 'same', from: { input: 0, kind: 'face', index: 0 }, to: [{ kind: 'face', index: 0 }] },
        { relation: 'generated', from: { input: 0, kind: 'face', index: 1 }, to: [{ kind: 'face', index: 1 }] },
      ],
      [face(0, fp([0, 0, 0], 100)), face(1, fp([0, 0, 10], 50))],
    );
    const keys = trackShape('f3', res, [base]).items.map((i) => i.key);
    expect(keys).toEqual(['f2/lat:x', 'f3/gen:(f2/lat:y)']);
  });

  it('a fillet face with no origin and no history is keyed from the edge between its two neighbours', () => {
    const base = trackShape('f2', hand([], [face(0, fp([0, 0, 0], 100), 'lat:e1'), face(1, fp([10, 0, 0], 100), 'lat:e2')]), []);
    const rounded = hand(
      [
        { relation: 'same', from: { input: 0, kind: 'face', index: 0 }, to: [{ kind: 'face', index: 0 }] },
        { relation: 'same', from: { input: 0, kind: 'face', index: 1 }, to: [{ kind: 'face', index: 1 }] },
      ],
      [face(0, fp([0, 0, 0], 100)), face(1, fp([10, 0, 0], 100)), face(2, fp([9, 0, 1], 3))],
      [edge(0, [0, 2]), edge(1, [1, 2])],
    );
    const fillet = trackShape('f6', rounded, [base]).items.find((i) => i.kind === 'face' && i.index === 2)!;
    expect(fillet.key).toBe('f6/gen:(f2/lat:e1&f2/lat:e2)');
  });

  it('an impossible fillet fails with FAILED_OPERATION and does not register a result', async () => {
    const k = new FakeKernel();
    const b = await box(k);
    await expect(k.run({ op: 'fillet', radius: 6, edges: [{ input: 0, kind: 'edge', index: 0 }] }, [b.shape])).rejects.toMatchObject({
      code: 'FAILED_OPERATION',
    });
    expect(k.liveTokens()).toBe(1);
  });

  it('a revolve through a full turn maps the profile face to the solid', async () => {
    const k = new FakeKernel();
    const res = await k.run({ op: 'revolve', frame: XY, region: RECT, axisOrigin: [0, 0, 0], axisDir: [0, 1, 0], angle: Math.PI * 2 }, []);
    expect(res.history.every((h) => h.to.every((t) => t.kind === 'solid'))).toBe(true);
    expect(res.faces.some((f) => f.origin === 'cap:start')).toBe(false);
  });

  it('trackShape keys the faces of a new prism by their creation labels, and an edge by its faces', async () => {
    const k = new FakeKernel();
    const b = await box(k);
    const tracked = trackShape('f2', b, []);
    const faceKeys = tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
    expect(faceKeys).toEqual(expect.arrayContaining(['f2/cap:bottom', 'f2/cap:top', 'f2/lat:e1', 'f2/lat:e4']));
    const edge = tracked.items.find((i) => i.kind === 'edge' && i.key === 'f2/cap:top&f2/lat:e1');
    expect(edge).toBeDefined();
  });
});

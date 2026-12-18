// P7-03 threads on the real kernel, with hand values. A rod is a circle of radius 3 (diameter 6) extruded 12 mm: 339.292 mm3
// (pi x 9 x 12). The M6x1 external groove of 12 mm (30-degree flanks, root flat P/6) has a void from the formula in
// externalRodVolume below: a real thread leaves 272.737 mm3. The R6 constants (267.744) are withdrawn. An internal M6x1 bore of 12 mm is the minor diameter 6 - 1.08253 = 4.91747 mm; in a block of
// radius 5 (942.478 mm3) the bore takes pi (4.91747/2)^2 12 mm3 and the groove takes 47.581 mm3 (section 5).
// Two real threads run in the default run. The rest are real too, behind CAD_KERNEL_FULL_THREAD=1 (the same name as the
// kernel's full thread matrix), so the default run stays short.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Regenerator, type RegenRun } from '../src/regen';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument } from '../src/testing/fixtures';
import type { Feature, HoleFeature, ModelDocument, ThreadFeature, TopoRef, PlaneRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';
import { circleSketch, pointSketch } from './support/mechanical-docs';

let kernel: RealKernel;
const PI = Math.PI;

/**
 * The hand value of a rod (diameter d, pitch P, length L) with the external groove cut at clearance c: the rod's volume less
 * the groove (Pappus, integrated over the radius: n times the integral of 2 pi r w(r) dr, n = L/P) and the turned-down shell.
 * The ISO profile: crest flat P/8 at the major, flanks at 30 degrees, root flat P/6 (P - P/8 - 2 depth tan 30).
 */
function externalRodVolume(d: number, P: number, L: number, c: number): number {
  const R = d / 2;
  const depth = 0.61343 * P;
  const root0 = R - depth;
  const cHW = (7 * P) / 16;
  const rHW = (P - P / 8 - 2 * depth * Math.tan(Math.PI / 6)) / 2;
  const slope = (cHW - rHW) / depth;
  const Rc = R - c / 2;
  const root = root0 - c / 2;
  const N = 4000;
  const h = (Rc - root) / N;
  let sum = 0;
  for (let i = 0; i <= N; i++) {
    const r = root + i * h;
    const f = 2 * PI * r * 2 * (rHW + (r - root) * slope);
    sum += (i === 0 || i === N ? 1 : i % 2 ? 4 : 2) * f;
  }
  const groove = ((sum * h) / 3) * (L / P);
  return PI * R * R * L - groove - PI * (R * R - Rc * Rc) * L;
}

const regens: Regenerator[] = [];
const FULL = process.env.CAD_KERNEL_FULL_THREAD === '1';
const full = (name: string, fn: () => unknown, timeout = 120_000) => (FULL ? it(name, fn, timeout) : it.skip(name, fn, timeout));

beforeAll(async () => {
  kernel = await RealKernel.create();
});

afterAll(async () => {
  for (const r of regens) await r.dispose();
  await kernel.dispose();
});

const XY: PlaneRef = { kind: 'origin', plane: 'XY' };

function newRegen(): Regenerator {
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  return regen;
}

async function regen(doc: ModelDocument): Promise<RegenRun> {
  return newRegen().regenerate(doc, { generation: 1 });
}

function volume(run: RegenRun, bodyId: string): number {
  const b = run.current.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId}`);
  return volumeOf(kernel, b.token);
}

/** A cylinder of radius r and height h, body `id`, from a circle on the XY plane. */
function cylinder(id: string, r: number, h: number): Feature[] {
  return [
    circleSketch(`s${id}`, XY, 0, 0, r),
    { id, name: id === 'rod' ? 'Rod' : 'Block', kind: 'extrude', suppressed: false, profiles: [{ sketchId: `s${id}`, outer: [`s${id}r`], holes: [] }], direction: { kind: 'oneSide', flip: false }, extent: { kind: 'blind', distance: { expr: `${h} mm` } }, operation: 'newBody' },
  ];
}

/** The rod's lateral face, named as the kernel names it (rod/lat:srr), with its cylinder fingerprint. */
const ROD_SIDE: TopoRef = {
  featureId: 'rod',
  type: 'face',
  key: 'rod/lat:srr',
  fingerprint: { type: 'face', geom: 'cylinder', centroid: [0, 0, 6], axis: [0, 0, -1], radius: 3, location: [0, 0, 0] },
  cardinality: 'one',
};

const ROD_TOP: TopoRef = {
  featureId: 'rod',
  type: 'face',
  key: 'rod/cap:top',
  fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 12], axis: [0, 0, 1] },
  cardinality: 'one',
};

function thread(over: Partial<ThreadFeature> = {}): ThreadFeature {
  return {
    id: 'th',
    name: 'Thread 1',
    kind: 'thread',
    suppressed: false,
    target: 'rod',
    threadType: 'external',
    subject: { kind: 'face', face: ROD_SIDE },
    standard: 'ISO-metric',
    size: 'M6',
    pitch: { expr: '1 mm' },
    length: { kind: 'length', value: { expr: '12 mm' } },
    hand: 'right',
    clearance: { expr: '0 mm' },
    representation: 'real',
    ...over,
  };
}

function rodDoc(extra: Feature[], rodRadius = 3, rodHeight = 12): ModelDocument {
  const base = sampleDocument({ fillet: false, chamfer: false });
  const rodFeatures = cylinder('rod', rodRadius, rodHeight);
  return { ...base, parameters: [], features: [...rodFeatures, ...extra] };
}

function errorOf(run: RegenRun, id: string): { code: string; message: string } {
  const s = run.current.features.get(id) as { state: string; code?: string; message?: string };
  expect(s.state).toBe('error');
  return { code: s.code!, message: s.message! };
}

describe('P7-03 drawn threads: the solid stays as it is, and the helix line is drawn', () => {
  it('a drawn M6x1 thread on the 12 mm rod leaves its 339.292 mm3, and the line is a helix of 12 turns at radius 3', async () => {
    const run = await regen(rodDoc([thread({ representation: 'drawn' })]));
    expect(run.current.features.get('th')).toEqual({ state: 'ok' });
    expect(volume(run, 'rod')).toBeCloseTo(339.292, 2);
    const line = run.current.threads.get('th')!;
    expect(line.radius).toBeCloseTo(3, 9);
    expect(line.length).toBeCloseTo(12, 9);
    expect(line.pitch).toBeCloseTo(1, 9);
    // 12 turns at 24 points each, plus the start: 289 points, from z = 0 to z = 12.
    expect(line.points.length).toBe(289);
    expect(line.points[0]![2]).toBeCloseTo(0, 9);
    expect(line.points.at(-1)![2]).toBeCloseTo(12, 9);
    for (const p of line.points) expect(Math.hypot(p[0], p[1])).toBeCloseTo(3, 9);
  });

  it('a drawn thread keeps the rod\'s face names, so a later step still finds the top face', async () => {
    const run = await regen(rodDoc([thread({ representation: 'drawn' })]));
    const keys = run.current.bodies.get('rod')!.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
    expect(keys).toContain('rod/cap:top');
  });

  it('a drawn internal thread in a bore of 4.917 mm is drawn at the bore radius', async () => {
    const block = cylinder('blk', 5, 12);
    const bore: Feature[] = [
      pointSketch('hs', XY, [{ id: 'h1', x: '0 mm', y: '0 mm' }]),
      { id: 'hole', name: 'Bore', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'hs', points: ['h1'], diameter: { expr: '4.917 mm' }, depth: { kind: 'through' } } as HoleFeature,
    ];
    const t = thread({
      id: 'th',
      target: 'blk',
      threadType: 'internal',
      subject: { kind: 'hole', featureId: 'hole', point: 'h1' },
      length: { kind: 'full' },
      representation: 'drawn',
    });
    const base = sampleDocument({ fillet: false, chamfer: false });
    const run = await regen({ ...base, parameters: [], features: [...block, ...bore, t] });
    expect(run.current.features.get('th')).toEqual({ state: 'ok' });
    const line = run.current.threads.get('th')!;
    expect(line.radius).toBeCloseTo(4.917 / 2, 6);
    expect(line.length).toBeCloseTo(12, 6);
  });
});

describe('P7-03 refusals in words: the diameter must fit the size, and the thread must be a cylinder', () => {
  it('a 5 mm rod is refused for M6, naming the right diameter and taking M5, which fits it', async () => {
    const run = await regen(rodDoc([thread({ representation: 'drawn' })], 2.5));
    const e = errorOf(run, 'th');
    expect(e.code).toBe('THREAD_DOES_NOT_FIT');
    expect(e.message).toContain('the rod is 5 mm across, but M6 needs 6 mm');
    expect(e.message).toContain('Take M5 for this rod: it needs 5 mm.');
  });

  it('a 5.0 mm bore (the tap drill) is refused for M6, which needs the minor diameter 4.917 mm', async () => {
    const block = cylinder('blk', 5, 12);
    const bore: Feature[] = [
      pointSketch('hs', XY, [{ id: 'h1', x: '0 mm', y: '0 mm' }]),
      { id: 'hole', name: 'Bore', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'hs', points: ['h1'], diameter: { expr: '5 mm' }, depth: { kind: 'through' } } as HoleFeature,
    ];
    const t = thread({ target: 'blk', threadType: 'internal', subject: { kind: 'hole', featureId: 'hole', point: 'h1' }, length: { kind: 'full' }, representation: 'drawn' });
    const base = sampleDocument({ fillet: false, chamfer: false });
    const run = await regen({ ...base, parameters: [], features: [...block, ...bore, t] });
    const e = errorOf(run, 'th');
    expect(e.code).toBe('THREAD_DOES_NOT_FIT');
    expect(e.message).toContain('needs 4.917 mm (the minor diameter 4.917 mm plus 0 mm clearance)');
  });

  it('a pitch that is not the size\'s pitch is refused: M6 has 1 mm', async () => {
    const run = await regen(rodDoc([thread({ representation: 'drawn', pitch: { expr: '1.25 mm' } })]));
    expect(errorOf(run, 'th')).toMatchObject({ code: 'THREAD_PITCH' });
  });

  it('"full" on a rod face is refused: the rod\'s length is not known from the face', async () => {
    const run = await regen(rodDoc([thread({ representation: 'drawn', length: { kind: 'full' } })]));
    expect(errorOf(run, 'th')).toMatchObject({ code: 'THREAD_FULL' });
  });

  it('a flat face is refused: a thread needs a cylinder', async () => {
    const run = await regen(rodDoc([thread({ representation: 'drawn', subject: { kind: 'face', face: ROD_TOP } })]));
    expect(errorOf(run, 'th')).toMatchObject({ code: 'THREAD_NOT_CYLINDER' });
  });

  it('a length shorter than one pitch is refused in words', async () => {
    const run = await regen(rodDoc([thread({ representation: 'drawn', length: { kind: 'length', value: { expr: '0.5 mm' } } })]));
    expect(errorOf(run, 'th')).toMatchObject({ code: 'THREAD_LENGTH' });
  });

  it('a hole threaded on another body is refused in words: the thread must be on the body the hole is in', async () => {
    const block = cylinder('blk', 5, 12);
    const bore: Feature[] = [
      pointSketch('hs', XY, [{ id: 'h1', x: '0 mm', y: '0 mm' }]),
      { id: 'hole', name: 'Bore', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'hs', points: ['h1'], diameter: { expr: '4.917 mm' }, depth: { kind: 'through' } } as HoleFeature,
    ];
    const t = thread({ target: 'rod', threadType: 'internal', subject: { kind: 'hole', featureId: 'hole', point: 'h1' }, length: { kind: 'full' }, representation: 'drawn' });
    const base = sampleDocument({ fillet: false, chamfer: false });
    const run = await regen({ ...base, parameters: [], features: [...rodDoc([]).features, ...block, ...bore, t] });
    expect(errorOf(run, 'th')).toMatchObject({ code: 'THREAD_TARGET' });
  });

  it('an internal thread on a rod (or an external one in a hole) is refused in words', async () => {
    const run = await regen(rodDoc([thread({ representation: 'drawn', threadType: 'internal' })]));
    expect(errorOf(run, 'th')).toMatchObject({ code: 'THREAD_KIND' });
  });
});

describe('P7-03 real threads: the groove is cut and the faces are kept (real kernel)', () => {
  it('a real M6x1 external thread, 12 mm, on the 12 mm rod leaves the formula value 272.737 mm3, and the top face keeps its name', async () => {
    const run = await regen(rodDoc([thread({ representation: 'real' })]));
    expect(run.current.features.get('th')).toEqual({ state: 'ok' });
    expect(Math.abs(volume(run, 'rod') - externalRodVolume(6, 1, 12, 0)) / externalRodVolume(6, 1, 12, 0)).toBeLessThan(0.005);
    const keys = run.current.bodies.get('rod')!.tracked.items.filter((i) => i.kind === 'face').map((i) => i.key);
    expect(keys).toContain('rod/cap:top');
}, 120_000);

  it('a real M6x1 internal thread, 12 mm, in a block of radius 5 with a 4.917 mm bore: about 942.478 - 227.84 - 47.581 mm3', async () => {
    const block = cylinder('blk', 5, 12);
    const bore: Feature[] = [
      pointSketch('hs', XY, [{ id: 'h1', x: '0 mm', y: '0 mm' }]),
      { id: 'hole', name: 'Bore', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'hs', points: ['h1'], diameter: { expr: '4.917 mm' }, depth: { kind: 'through' } } as HoleFeature,
    ];
    const t = thread({ target: 'blk', threadType: 'internal', subject: { kind: 'hole', featureId: 'hole', point: 'h1' }, length: { kind: 'full' }, representation: 'real' });
    const base = sampleDocument({ fillet: false, chamfer: false });
    const run = await regen({ ...base, parameters: [], features: [...block, ...bore, t] });
    expect(run.current.features.get('th')).toEqual({ state: 'ok' });
    const bore12 = Math.PI * (4.917 / 2) ** 2 * 12;
    const expected = Math.PI * 25 * 12 - bore12 - 47.581;
    expect(Math.abs(volume(run, 'blk') - expected) / expected).toBeLessThan(0.005);
  }, 120_000);

  // The clearance moves the whole profile in by c/2 (ISO 965 style): the rod is turned down by 0.1 mm on the radius along the
  // thread. The hand value is the formula (externalRodVolume).
  full('a clearance of 0.2 mm on the external M6x1 leaves the formula value (whole-profile clearance)', async () => {
    const run = await regen(rodDoc([thread({ representation: 'real', clearance: { expr: '0.2 mm' } })]));
    expect(run.current.features.get('th')).toEqual({ state: 'ok' });
    const hand = externalRodVolume(6, 1, 12, 0.2);
    expect(Math.abs(volume(run, 'rod') - hand) / hand).toBeLessThan(0.005);
  });

  full('a left-hand M6x1 is the mirror of the right hand: the same formula value', async () => {
    const run = await regen(rodDoc([thread({ representation: 'real', hand: 'left' })]));
    expect(run.current.features.get('th')).toEqual({ state: 'ok' });
    const hand = externalRodVolume(6, 1, 12, 0);
    expect(Math.abs(volume(run, 'rod') - hand) / hand).toBeLessThan(0.005);
  });

  full('a changed length: 8 mm of M6x1 leaves the formula value for 8 mm', async () => {
    const run = await regen(rodDoc([thread({ representation: 'real', length: { kind: 'length', value: { expr: '8 mm' } } })]));
    expect(run.current.features.get('th')).toEqual({ state: 'ok' });
    // The rod stays 12 mm; the groove is 8 turns of 1 mm, which is 8/12 of the 12 mm groove's void.
    const void12 = PI * 9 * 12 - externalRodVolume(6, 1, 12, 0);
    const hand = PI * 9 * 12 - (void12 * 8) / 12;
    expect(Math.abs(volume(run, 'rod') - hand) / hand).toBeLessThan(0.005);
  });

  full('a hole placed after a real thread still regenerates: the later step finds the body', async () => {
    const top: Feature = { id: 'top12', name: 'Top plane', kind: 'referencePlane', suppressed: false, spec: { method: 'offset', base: XY, distance: { expr: '12 mm' } } };
    const hole: Feature[] = [
      pointSketch('hs2', { kind: 'referencePlane', featureId: 'top12' }, [{ id: 'g1', x: '0 mm', y: '0 mm' }]),
      { id: 'hole2', name: 'Pin hole', kind: 'hole', suppressed: false, target: 'rod', sketchId: 'hs2', points: ['g1'], diameter: { expr: '1 mm' }, depth: { kind: 'blind', depth: { expr: '2 mm' } } } as HoleFeature,
    ];
    const run = await regen(rodDoc([top, thread({ representation: 'real' }), ...hole]));
    expect(run.current.features.get('th')).toEqual({ state: 'ok' });
    expect(run.current.features.get('hole2')).toEqual({ state: 'ok' });
  });
});

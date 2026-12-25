// P7-05: the printability checks, on parts the real kernel makes. Expected numbers are hand values (see each test).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInProcessClient, type InProcessClient } from '@cad/kernel/testing';
import type { KernelResult, ShapeToken } from '@cad/kernel';
import { DEFAULT_PRINT_SETTINGS, PrintCheckCancelled, runPrintCheck, verdictOf, type PartPrintReport, type PrintBed, type PrintOptions, type PrintPart, type PrintSettings } from './print-checks';
import type { PrintFace } from './print-checks';

let client: InProcessClient;
beforeAll(() => {
  client = createInProcessClient();
});
afterAll(async () => {
  await client.client.dispose();
});

const kc = () => client.client;

/** The part as the checks read it: the kernel's tessellation, its face descriptions and its validity. */
async function partOf(token: ShapeToken, name: string, bodyId = name): Promise<PrintPart> {
  const k = kc();
  const tess = await k.tessellate(token, 0.05, 0.25);
  const desc = await k.describe(token);
  const props = await k.properties(token);
  const faces: PrintFace[] = desc.faces.map((f) => ({
    index: f.index,
    geom: f.fingerprint.geom,
    centroid: f.fingerprint.centroid,
    ...(f.fingerprint.axis ? { axis: f.fingerprint.axis } : {}),
    ...(f.fingerprint.radius !== undefined ? { radius: f.fingerprint.radius } : {}),
    ...(f.fingerprint.location ? { location: f.fingerprint.location } : {}),
  }));
  return {
    bodyId,
    name,
    mesh: { positions: tess.positions, normals: tess.normals, indices: tess.indices, triangleFace: tess.triangleFace },
    faces,
    kernelValid: props.valid,
  };
}

async function box(x: number, y: number, z: number, at: [number, number, number] = [0, 0, 0]): Promise<KernelResult> {
  const b = await kc().run({ op: 'box', x, y, z }, []);
  if (at[0] === 0 && at[1] === 0 && at[2] === 0) return b;
  return kc().run({ op: 'translate', x: at[0], y: at[1], z: at[2] }, [b.shape]);
}

/** The parts below were made for this bed, so the tests name it and do not follow the default printer. */
const SETTINGS: PrintSettings = { ...DEFAULT_PRINT_SETTINGS, bed: { x: 220, y: 220, z: 250 } };

function settingsWith(patch: { minWall?: number; minHole?: number; bed?: Partial<PrintBed> }): PrintSettings {
  return {
    ...SETTINGS,
    ...patch,
    bed: { ...SETTINGS.bed, ...(patch.bed ?? {}) },
  };
}

function optionsWith(patch: Partial<PrintOptions> = {}): PrintOptions {
  return { up: 'z', settings: SETTINGS, samples: 4000, seed: 7, ...patch };
}

async function checkOne(part: PrintPart, options: PrintOptions = optionsWith()): Promise<PartPrintReport> {
  const [report] = await runPrintCheck([part], options, { progress: () => undefined, cancelled: () => false, pause: () => Promise.resolve() });
  return report!;
}

const kinds = (r: PartPrintReport) => r.problems.map((p) => p.kind);

describe('overhangs', () => {
  it('a plate on a 10 x 10 column: the plate underside is 40 x 40 less the column, 1500 mm2', async () => {
    // Column 10 x 10 x 20 on the bed; plate 40 x 40 x 5 whose underside (z = 20) is 1600 mm2 with the column's 100 mm2 hidden in it.
    const column = await box(10, 10, 20);
    const plate = await box(40, 40, 5, [-15, -15, 20]);
    const body = await kc().run({ op: 'fuse', unify: true }, [column.shape, plate.shape]);
    const r = await checkOne(await partOf(body.shape, 'plate on column'));
    expect(r.overhangArea).toBeCloseTo(1500, 0);
    expect(kinds(r)).toContain('overhang');
    // The bed is the column's foot (100 mm2) and nothing else is level with it.
    expect(r.bedArea).toBeCloseTo(100, 0);
    // Upside down the plate lies on the bed and nothing hangs over. That way up is already the best.
    expect(r.better).toEqual({ up: '-z', overhang: 0 });
    expect((await checkOne(await partOf(body.shape, 'plate on column'), optionsWith({ up: '-z' }))).better).toBeNull();
    // The overhang is reported where it is: under the plate, at its centre height.
    const at = r.problems.find((p) => p.kind === 'overhang')!.at!;
    expect(at[2]).toBeCloseTo(20, 1);
  });

  it('a block stood on its base has no overhang; the same block upside down has its top as the bed', async () => {
    const b = await box(40, 20, 10);
    const up = await checkOne(await partOf(b.shape, 'block'));
    expect(up.overhangArea).toBeCloseTo(0, 6);
    expect(up.bedArea).toBeCloseTo(800, 0);
    // The bottom of the block now faces up, so its top (800 mm2) is on the bed, and nothing hangs over it.
    const down = await checkOne(await partOf(b.shape, 'block'), optionsWith({ up: '-z' }));
    expect(down.overhangArea).toBeCloseTo(0, 6);
    expect(down.bedArea).toBeCloseTo(800, 0);
  });
});

describe('bed', () => {
  it('a part taller than the bed is reported, with the bed height in words', async () => {
    const tall = await box(10, 10, 240);
    const part = await partOf(tall.shape, 'tower');
    expect((await checkOne(part)).problems.some((p) => p.kind === 'bed')).toBe(false);
    const short = await checkOne(part, optionsWith({ settings: settingsWith({ bed: { z: 230 } }) }));
    const bedProblem = short.problems.find((p) => p.kind === 'bed');
    expect(bedProblem?.text).toMatch(/240 mm tall/);
    expect(bedProblem?.text).toMatch(/bed is 230 mm high/);
  });

  it('a long part that fits from corner to corner says by how much to turn it', async () => {
    const long = await partOf((await box(240, 20, 10)).shape, 'long');
    const small = await checkOne(long);
    expect(small.problems.find((p) => p.kind === 'bed')?.text).toMatch(/It fits when you turn it (\d+)° flat on the plate/);
    const never = await checkOne(await partOf((await box(400, 20, 10)).shape, 'too long'));
    expect(never.problems.find((p) => p.kind === 'bed')?.text).toMatch(/does not fit in any direction/);
  });

  it('a footprint wider than the bed in both orientations is reported', async () => {
    const wide = await box(300, 20, 10);
    const r = await checkOne(await partOf(wide.shape, 'wide'));
    expect(r.problems.some((p) => p.kind === 'bed' && /footprint/.test(p.text))).toBe(true);
    expect(r.footprint[0]).toBeCloseTo(300, 6);
  });
});

describe('walls', () => {
  it('a 40 x 20 x 10 box shelled to 0.5 mm walls: the thin walls are found and marked, and thicker ones are not', async () => {
    const box40 = await box(40, 20, 10);
    const top = box40.faces.find((f) => f.fingerprint.geom === 'plane' && f.fingerprint.axis?.[2] === 1 && f.fingerprint.centroid[2] === 10)!;
    const thin = await kc().run({ op: 'shell', thickness: 0.5, faces: [{ input: 0, kind: 'face', index: top.index }] }, [box40.shape]);
    const r = await checkOne(await partOf(thin.shape, 'thin shell'));
    const walls = r.problems.filter((p) => p.kind === 'wall');
    expect(walls.length).toBeGreaterThan(0);
    expect(r.minWall).not.toBeNull();
    expect(r.minWall!).toBeGreaterThan(0.45);
    expect(r.minWall!).toBeLessThan(0.55);
    for (const w of walls) {
      expect(w.at).not.toBeNull();
      expect(w.text).toMatch(/Wall 0\.5\d* mm thick/);
    }
    // A 2 mm wall is not under the 0.8 mm limit: no wall problem.
    const thick = await kc().run({ op: 'shell', thickness: 2, faces: [{ input: 0, kind: 'face', index: top.index }] }, [box40.shape]);
    const ok = await checkOne(await partOf(thick.shape, 'thick shell'));
    expect(ok.problems.filter((p) => p.kind === 'wall')).toHaveLength(0);
    expect(ok.minWall!).toBeGreaterThan(1.95);
  });

  it('the wall limit is a setting: raising it to 3 mm reports the 2 mm wall', async () => {
    const box40 = await box(40, 20, 10);
    const top = box40.faces.find((f) => f.fingerprint.geom === 'plane' && f.fingerprint.axis?.[2] === 1 && f.fingerprint.centroid[2] === 10)!;
    const thick = await kc().run({ op: 'shell', thickness: 2, faces: [{ input: 0, kind: 'face', index: top.index }] }, [box40.shape]);
    const r = await checkOne(await partOf(thick.shape, 'thick shell'), optionsWith({ settings: settingsWith({ minWall: 3 }) }));
    expect(r.problems.some((p) => p.kind === 'wall')).toBe(true);
  });
});

describe('holes', () => {
  it('a 0.6 mm hole through a block is reported at its place; a 2 mm hole is not; a 0.6 mm pin is not a hole', async () => {
    const block40 = await box(40, 20, 10);
    const pin = await kc().run({ op: 'cylinder', radius: 0.3, height: 20 }, []);
    const holeTool = await kc().run({ op: 'translate', x: 20, y: 10, z: -5 }, [pin.shape]);
    const holed = await kc().run({ op: 'cut' }, [block40.shape, holeTool.shape]);
    const r = await checkOne(await partOf(holed.shape, 'holed'));
    const holes = r.problems.filter((p) => p.kind === 'hole');
    expect(holes).toHaveLength(1);
    expect(holes[0]!.text).toMatch(/Hole 0\.6 mm across/);
    expect(holes[0]!.at![0]).toBeCloseTo(20, 1);
    expect(holes[0]!.at![1]).toBeCloseTo(10, 1);

    const wide = await kc().run({ op: 'cylinder', radius: 1, height: 20 }, []);
    const wideTool = await kc().run({ op: 'translate', x: 20, y: 10, z: -5 }, [wide.shape]);
    const wideHoled = await kc().run({ op: 'cut' }, [(await box(40, 20, 10)).shape, wideTool.shape]);
    expect((await checkOne(await partOf(wideHoled.shape, 'wide hole'))).problems.filter((p) => p.kind === 'hole')).toHaveLength(0);

    const boss = await kc().run({ op: 'translate', x: 20, y: 10, z: 10 }, [pin.shape]);
    const pinned = await kc().run({ op: 'fuse', unify: true }, [(await box(40, 20, 10)).shape, boss.shape]);
    expect((await checkOne(await partOf(pinned.shape, 'pin'))).problems.filter((p) => p.kind === 'hole')).toHaveLength(0);
  });
});

describe('closed, valid, lumps, bed face', () => {
  it('a block is closed, valid, one lump, with its bottom on the bed: no problem found', async () => {
    const b = await box(40, 20, 10);
    const r = await checkOne(await partOf(b.shape, 'block'));
    expect(r.problems).toEqual([]);
    expect(r.boundaryEdges).toBe(0);
    expect(r.nonManifoldEdges).toBe(0);
    expect(r.lumps).toBe(1);
    expect(verdictOf(r)).toBe('No problem found');
  });

  it('a mesh with one triangle removed is not closed: the open edges are reported', async () => {
    const b = await box(40, 20, 10);
    const part = await partOf(b.shape, 'holey mesh');
    const cut = { ...part, mesh: { ...part.mesh, indices: part.mesh.indices.slice(3) } };
    const r = await checkOne(cut);
    expect(r.boundaryEdges).toBe(3);
    expect(kinds(r)).toContain('closed');
  });

  it('two blocks that do not touch are two lumps; joined face to face they are one', async () => {
    const a = await box(10, 10, 10);
    const far = await box(10, 10, 10, [30, 0, 0]);
    const apart = await kc().run({ op: 'fuse', unify: true }, [a.shape, far.shape]);
    expect(apart.solids).toBe(2);
    const r = await checkOne(await partOf(apart.shape, 'two lumps'));
    expect(r.lumps).toBe(2);
    expect(kinds(r)).toContain('lumps');

    const near = await box(10, 10, 10, [10, 0, 0]);
    const joined = await kc().run({ op: 'fuse', unify: true }, [(await box(10, 10, 10)).shape, near.shape]);
    const j = await checkOne(await partOf(joined.shape, 'joined'));
    expect(j.lumps).toBe(1);
  });

  it('a sphere rests on a point: no flat face is on the bed', async () => {
    const s = await kc().run({ op: 'sphere', radius: 10 }, []);
    const r = await checkOne(await partOf(s.shape, 'sphere'));
    expect(kinds(r)).toContain('bedFace');
    expect(r.bedArea).toBeLessThan(1e-6);
  });
});

describe('a part with about a hundred faces', () => {
  it('a 100 x 60 x 10 plate with 60 round holes runs the full check in under 5 s, and the time is printed', async () => {
    let plate = await box(100, 60, 10);
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j < 6; j++) {
        const pin = await kc().run({ op: 'cylinder', radius: 2, height: 20 }, []);
        const at = await kc().run({ op: 'translate', x: 10 + i * 9, y: 8 + j * 9, z: -5 }, [pin.shape]);
        plate = await kc().run({ op: 'cut' }, [plate.shape, at.shape]);
      }
    }
    const part = await partOf(plate.shape, 'plate with holes');
    expect(part.faces.length).toBeGreaterThanOrEqual(60);
    const started = performance.now();
    const r = await checkOne(part);
    const elapsed = performance.now() - started;
    // eslint-disable-next-line no-console
    console.log(`print check, ${part.faces.length} faces, ${part.mesh.indices.length / 3} triangles: ${elapsed.toFixed(0)} ms`);
    expect(elapsed).toBeLessThan(5000);
    expect(r.holes.length).toBe(0);
  }, 120_000);
});

describe('progress and cancel', () => {
  it('progress is reported in order and ends at 1; a cancel stops the check', async () => {
    const b = await box(40, 20, 10);
    const part = await partOf(b.shape, 'block');
    const fractions: number[] = [];
    await runPrintCheck([part], optionsWith(), { progress: (f) => fractions.push(f), cancelled: () => false, pause: () => Promise.resolve() });
    expect(fractions.length).toBeGreaterThan(3);
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]!).toBeGreaterThanOrEqual(fractions[i - 1]!);
    expect(fractions[fractions.length - 1]).toBe(1);

    let polls = 0;
    await expect(
      runPrintCheck([part], optionsWith(), { progress: () => undefined, cancelled: () => ++polls > 2, pause: () => Promise.resolve() }),
    ).rejects.toBeInstanceOf(PrintCheckCancelled);
  });
});

describe('memory and degenerate input', () => {
  it('repeating the check on the same part leaves the kernel handle count where it was', async () => {
    const b = await box(40, 20, 10);
    const part = await partOf(b.shape, 'block');
    await checkOne(part);
    const before = await kc().stats();
    for (let i = 0; i < 10; i++) {
      await checkOne(part);
      const p = await partOf(b.shape, 'block');
      expect(p.faces.length).toBe(6);
    }
    const after = await kc().stats();
    expect(after.liveHandles).toBe(before.liveHandles);
  });

  it('an empty mesh (no triangles, a part that tessellated to nothing) is reported as not closed and does not throw', async () => {
    const b = await box(10, 10, 10);
    const part = await partOf(b.shape, 'empty');
    const empty: PrintPart = { ...part, mesh: { positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0), triangleFace: new Uint32Array(0) } };
    const r = await checkOne(empty);
    expect(r.size).toEqual([0, 0, 0]);
    expect(kinds(r)).toContain('closed');
    expect(verdictOf(r)).not.toBe('No problem found');
  });

  it('a zero-thickness shell is refused by the kernel, so the check never sees it', async () => {
    const b = await box(40, 20, 10);
    const top = b.faces.find((f) => f.fingerprint.geom === 'plane' && f.fingerprint.centroid[2] === 10)!;
    await expect(kc().run({ op: 'shell', thickness: 0, faces: [{ input: 0, kind: 'face', index: top.index }] }, [b.shape])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

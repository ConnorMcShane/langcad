/**
 * Lofts on the real kernel. Hand values: a frustum of two rectangles, h/3 * (A0 + A1 + sqrt(A0 A1)); a stack of frusta; a cone
 * from a section to an apex. A smooth loft through three sections has no closed form, so it is checked against a
 * triangle-mesh volume (divergence theorem), which is an independent sum. Research: R6_SWEEP_LOFT_THREAD_IMPORT.md section 3.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { verifyHistory } from './helpers.js';
import type { KernelResult, ShapeToken } from '../src/contract.js';
import type { PlanarProfile, Vec3 } from '../src/types.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

/** A rectangle w by h in the plane z = z0, centred on the z axis. */
function section(w: number, h: number, z0: number): PlanarProfile {
  return {
    frame: { origin: [0, 0, z0], normal: [0, 0, 1], xDir: [1, 0, 0] },
    outer: {
      kind: 'path',
      start: [-w / 2, -h / 2],
      segments: [
        { kind: 'line', to: [w / 2, -h / 2], label: 'a' },
        { kind: 'line', to: [w / 2, h / 2], label: 'b' },
        { kind: 'line', to: [-w / 2, h / 2], label: 'c' },
        { kind: 'line', to: [-w / 2, -h / 2], label: 'd' },
      ],
    },
  };
}

async function sectionToken(p: PlanarProfile): Promise<ShapeToken> {
  return (await s.run({ op: 'profileFace', profile: p }, [])).shape;
}

async function loft(sections: PlanarProfile[], ruled: boolean, extra: { startPoint?: Vec3; endPoint?: Vec3 } = {}): Promise<{ r: KernelResult; inputs: ShapeToken[] }> {
  const inputs: ShapeToken[] = [];
  for (const p of sections) inputs.push(await sectionToken(p));
  const r = await s.run({ op: 'loft', ruled, ...extra }, inputs);
  return { r, inputs };
}

function within(actual: number, hand: number, relTol = 1e-3): void {
  expect(Math.abs(actual - hand) / Math.abs(hand), `volume ${actual} against hand ${hand}`).toBeLessThanOrEqual(relTol);
}

/** The volume from a triangle mesh (divergence theorem), an independent sum over the tessellation. */
function meshVolume(token: ShapeToken): number {
  const m = s.tessellate(token, 0.02, 0.1);
  const P = m.positions;
  const I = m.indices;
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t]! * 3;
    const b = I[t + 1]! * 3;
    const c = I[t + 2]! * 3;
    v += (P[a]! * (P[b + 1]! * P[c + 2]! - P[b + 2]! * P[c + 1]!) - P[a + 1]! * (P[b]! * P[c + 2]! - P[b + 2]! * P[c]!) + P[a + 2]! * (P[b]! * P[c + 1]! - P[b + 1]! * P[c]!)) / 6;
  }
  return v;
}

function expectSolid(r: KernelResult): void {
  expect(r.solids).toBe(1);
  expect(s.properties(r.shape).valid).toBe(true);
  expect(r.volume).toBeGreaterThan(0);
}

describe('loft: hand values', () => {
  it('a ruled frustum 40 x 20 to 20 x 10 over 30 mm is h/3 (A0 + A1 + sqrt(A0 A1)) = 14000 mm^3, six faces, named by section edge and span', async () => {
    const { r, inputs } = await loft([section(40, 20, 0), section(20, 10, 30)], true);
    expectSolid(r);
    within(r.volume, 14000, 1e-6);
    expect(r.faces).toHaveLength(6);
    const names = r.faces.map((f) => f.origin ?? '').sort();
    expect(names).toEqual(['cap:end', 'cap:start', 'lat:a@0-1', 'lat:b@0-1', 'lat:c@0-1', 'lat:d@0-1']);
    verifyHistory(s, r, inputs, 'ruled frustum');
    s.releaseSync(r.shape);
    for (const t of inputs) s.releaseSync(t);
  });

  it('a smooth frustum of two sections is the same solid, 14000 mm^3, with one face per edge', async () => {
    const { r } = await loft([section(40, 20, 0), section(20, 10, 30)], false);
    expectSolid(r);
    within(r.volume, 14000, 1e-6);
    expect(r.faces).toHaveLength(6);
    expect(r.faces.map((f) => f.origin ?? '').filter((o) => o.startsWith('lat:')).sort()).toEqual(['lat:a', 'lat:b', 'lat:c', 'lat:d']);
    s.releaseSync(r.shape);
  });

  it('three sections 40 x 20, 60 x 30, 40 x 20 at z = 0, 20, 40, ruled: two frusta, 2 * 20/3 * 3800 = 50666.67 mm^3', async () => {
    const { r, inputs } = await loft([section(40, 20, 0), section(60, 30, 20), section(40, 20, 40)], true);
    expectSolid(r);
    within(r.volume, 50666.6667, 1e-6);
    expect(r.faces).toHaveLength(10);
    const laterals = r.faces.filter((f) => (f.origin ?? '').startsWith('lat:'));
    expect(laterals).toHaveLength(8);
    expect(new Set(laterals.map((f) => (f.origin ?? '').split('@')[1]))).toEqual(new Set(['0-1', '1-2']));
    expect(r.faces.filter((f) => f.origin?.endsWith('@0-1'))).toHaveLength(4);
    expect(r.faces.filter((f) => f.origin?.endsWith('@1-2'))).toHaveLength(4);
    verifyHistory(s, r, inputs, 'ruled three sections');
    s.releaseSync(r.shape);
    for (const t of inputs) s.releaseSync(t);
  });

  it('three sections, smooth: one face per edge across all sections, and its volume is measured against the mesh (no closed form)', async () => {
    const { r } = await loft([section(40, 20, 0), section(60, 30, 20), section(40, 20, 40)], false);
    expectSolid(r);
    expect(r.faces.filter((f) => f.origin === 'lat:a' || f.origin === 'lat:b' || f.origin === 'lat:c' || f.origin === 'lat:d')).toHaveLength(4);
    const mesh = meshVolume(r.shape);
    expect(Math.abs(mesh - r.volume) / r.volume).toBeLessThan(0.01);
    s.releaseSync(r.shape);
  });

  it('two sections, the second 20 x 10 at z = 20, then an apex at z = 30: frustum 9333.33 + cone 200 * 10 / 3 = 10000 mm^3', async () => {
    const { r } = await loft([section(40, 20, 0), section(20, 10, 20)], true, { endPoint: [0, 0, 30] });
    expectSolid(r);
    within(r.volume, 10000, 1e-6);
    expect(r.faces.some((f) => f.origin === 'cap:start')).toBe(true);
    expect(r.faces.some((f) => f.origin === 'cap:end')).toBe(false);
    expect(r.faces.filter((f) => f.origin?.endsWith('@apex-0') || f.origin?.endsWith('@1-apex')).length).toBeGreaterThan(0);
    s.releaseSync(r.shape);
  });
});

describe('loft: differing section counts', () => {
  it('a circle of radius 10 to a 20 x 20 square over 30 mm gives a valid solid, measured against the mesh', async () => {
    const circle: PlanarProfile = {
      frame: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] },
      outer: { kind: 'circle', center: [0, 0], radius: 10, label: 'round' },
    };
    const { r } = await loft([circle, section(20, 20, 30)], true);
    expectSolid(r);
    const mesh = meshVolume(r.shape);
    expect(Math.abs(mesh - r.volume) / r.volume).toBeLessThan(0.01);
    // The circle is split to match the square's four sides. Its corners are not the circle's own, but with two sections
    // every side runs from one to the other, so each takes its name from the side of the square. The circle starts in the
    // middle of one side, which gives two faces: they are numbered.
    expect(r.faces.find((f) => f.origin === 'cap:start')).toBeDefined();
    expect(r.faces.find((f) => f.origin === 'cap:end')).toBeDefined();
    const sides = r.faces.map((f) => f.origin).filter((o) => o !== 'cap:start' && o !== 'cap:end');
    expect(sides.sort()).toEqual(['lat:round|a@0-1', 'lat:round|b.1@0-1', 'lat:round|b.2@0-1', 'lat:round|c@0-1', 'lat:round|d@0-1']);
    s.releaseSync(r.shape);
  });
});

describe('loft: refusals', () => {
  async function failure(fn: () => Promise<unknown>): Promise<KernelError> {
    try {
      await fn();
    } catch (e) {
      if (e instanceof KernelError) return e;
      throw e;
    }
    throw new Error('expected a KernelError');
  }

  it('one section is INVALID_INPUT', async () => {
    const t = await sectionToken(section(10, 10, 0));
    const err = await failure(() => s.run({ op: 'loft', ruled: true }, [t]));
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.feature).toBe('loft');
  });

  it('a section with a hole is UNSUPPORTED_OPERATION, which names the sweep as the way to make holes', async () => {
    const holed: PlanarProfile = { ...section(40, 40, 0), holes: [{ kind: 'path', start: [-5, -5], segments: [{ kind: 'line', to: [5, -5] }, { kind: 'line', to: [5, 5] }, { kind: 'line', to: [-5, 5] }, { kind: 'line', to: [-5, -5] }] }] };
    const err = await failure(() => loft([holed, section(20, 20, 30)], true));
    expect(err.reason).toBe('UNSUPPORTED_OPERATION');
    expect(err.message).toContain('sweep');
  });

  it('an apex in the plane of its neighbouring section is DEGENERATE_GEOMETRY', async () => {
    const err = await failure(() => loft([section(40, 20, 0), section(20, 10, 30)], true, { endPoint: [5, 0, 30] }));
    expect(err.reason).toBe('DEGENERATE_GEOMETRY');
  });

  it('a NaN apex is INVALID_INPUT, not a NaN geometry', async () => {
    const err = await failure(() => loft([section(40, 20, 0), section(20, 10, 30)], true, { endPoint: [0, Number.NaN, 30] }));
    expect(err.code).toBe('INVALID_INPUT');
  });

  it('after the refusals the session still lofts', async () => {
    const { r } = await loft([section(40, 20, 0), section(20, 10, 30)], true);
    within(r.volume, 14000, 1e-6);
    s.releaseSync(r.shape);
  });
});

describe('loft: memory', () => {
  it('repeating the same loft 50 times leaves the live handle and token counts where they started', async () => {
    const once = async () => {
      const { r, inputs } = await loft([section(40, 20, 0), section(20, 10, 30)], true);
      s.releaseSync(r.shape);
      for (const t of inputs) s.releaseSync(t);
    };
    await once();
    const base = s.stats();
    for (let i = 0; i < 50; i++) {
      await once();
      expect(s.stats(), `after loft ${i + 1}`).toEqual(base);
    }
  });
});

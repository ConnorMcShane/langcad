/**
 * Sweeps and paths on the real kernel. Every volume is checked against a hand calculation (mm^3, within 0.1 %), every
 * result is valid, closed and one solid per profile, and every face is named from its source. The round corner's hand
 * value is derived in the test: the two legs less their overlap, plus the round transition (a quarter disc of radius
 * w/2 and height h). Research: docs/notes/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md section 2.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { verifyHistory } from './helpers.js';
import type { KernelResult, ShapeToken } from '../src/contract.js';
import type { PlanarProfile, PathSegment3, Vec3 } from '../src/types.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

/** A closed rectangle of width w (along the frame's xDir) and height h, centred on the frame origin. */
function rect(origin: Vec3, normal: Vec3, xDir: Vec3, w: number, h: number, labels: [string, string, string, string] = ['a', 'b', 'c', 'd']): PlanarProfile {
  return {
    frame: { origin, normal, xDir },
    outer: {
      kind: 'path',
      start: [-w / 2, -h / 2],
      segments: [
        { kind: 'line', to: [w / 2, -h / 2], label: labels[0] },
        { kind: 'line', to: [w / 2, h / 2], label: labels[1] },
        { kind: 'line', to: [-w / 2, h / 2], label: labels[2] },
        { kind: 'line', to: [-w / 2, -h / 2], label: labels[3] },
      ],
    },
  };
}

/** A path (3D) from `start` through the segments. */
function pathOp(start: Vec3, segments: PathSegment3[]) {
  return { op: 'path' as const, start, segments };
}

async function profileToken(p: PlanarProfile): Promise<ShapeToken> {
  return (await s.run({ op: 'profileFace', profile: p }, [])).shape;
}

async function pathToken(start: Vec3, segments: PathSegment3[]): Promise<ShapeToken> {
  return (await s.run(pathOp(start, segments), [])).shape;
}

/** Sweep profile tokens along a path token, releasing the path afterwards is the caller's job. */
async function sweepOf(profiles: ShapeToken[], path: ShapeToken, orientation: 'fixed' | 'follow' | 'upright', corner: 'mitre' | 'round', extra: { up?: Vec3; twist?: number } = {}): Promise<KernelResult> {
  return s.run({ op: 'sweep', orientation, corner, ...extra }, [...profiles, path]);
}

/** Relative error check against a hand value. */
function within(actual: number, hand: number, relTol = 1e-3): void {
  expect(Math.abs(actual - hand) / Math.abs(hand), `volume ${actual} against hand ${hand}`).toBeLessThanOrEqual(relTol);
}

/** Valid, closed, one solid, with volume: the checks every sweep result must pass. */
function expectSolid(r: KernelResult, solids = 1): void {
  expect(r.solids).toBe(solids);
  expect(s.properties(r.shape).valid).toBe(true);
  expect(r.volume).toBeGreaterThan(0);
}

/** Every face of a sweep result carries a name. */
function namedFaces(r: KernelResult): string[] {
  return r.faces.map((f) => f.origin ?? '').filter((x) => x !== '');
}

async function failure(fn: () => Promise<unknown>): Promise<KernelError> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof KernelError) return e;
    throw new Error(`expected a KernelError, got ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
  }
  throw new Error('expected a KernelError, but the call succeeded');
}

describe('sweep: hand values', () => {
  it('a straight 10 x 5 section along 50 mm is A * L = 2500 mm^3, with six faces named by profile edge and path edge', async () => {
    const prof = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 50], label: 'z' }]);
    const r = await sweepOf([prof], path, 'fixed', 'mitre');
    expectSolid(r);
    within(r.volume, 2500, 1e-6);
    expect(r.faces).toHaveLength(6);
    expect(r.edges.length).toBeGreaterThan(0);
    expect(namedFaces(r).sort()).toEqual(['cap:end', 'cap:start', 'lat:a/z', 'lat:b/z', 'lat:c/z', 'lat:d/z']);
    verifyHistory(s, r, [prof, path], 'straight sweep');
    s.releaseSync(r.shape);
  });

  it('a 90 degree bend of radius 40 with the section centred on the path: A * R * theta = 3141.59 mm^3 (Pappus), for each orientation', async () => {
    const hand = 50 * 40 * (Math.PI / 2);
    for (const orientation of ['fixed', 'follow', 'upright'] as const) {
      const prof = await profileToken(rect([40, 0, 0], [0, 1, 0], [1, 0, 0], 10, 5));
      const path = await pathToken([40, 0, 0], [{ kind: 'arc', via: [40 * Math.SQRT1_2, 40 * Math.SQRT1_2, 0], to: [0, 40, 0], label: 'arc' }]);
      const r = await sweepOf([prof], path, orientation, 'mitre', orientation === 'upright' ? { up: [0, 0, 1] } : {});
      expectSolid(r);
      within(r.volume, hand);
      expect(r.faces).toHaveLength(6);
      verifyHistory(s, r, [prof, path], `bend ${orientation}`);
      s.releaseSync(r.shape);
      s.releaseSync(prof);
      s.releaseSync(path);
    }
  });

  it('an L corner (50 + 50) with a mitre: A * (L1 + L2) = 5000 mm^3, every one of the ten faces named', async () => {
    const prof = await profileToken(rect([0, 0, 0], [1, 0, 0], [0, 1, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [
      { kind: 'line', to: [50, 0, 0], label: 'x' },
      { kind: 'line', to: [50, 50, 0], label: 'y' },
    ]);
    const r = await sweepOf([prof], path, 'fixed', 'mitre');
    expectSolid(r);
    within(r.volume, 5000, 1e-6);
    expect(r.faces).toHaveLength(10);
    expect(namedFaces(r)).toHaveLength(10);
    verifyHistory(s, r, [prof, path], 'mitre corner');
    s.releaseSync(r.shape);
  });

  it('a round corner: legs 5000 - 125 (their overlap) + 98.17 (the quarter disc) = 4973.17 mm^3, with the three round faces named by the vertex', async () => {
    const hand = 5000 - 125 + (Math.PI / 4) * 125;
    const prof = await profileToken(rect([0, 0, 0], [1, 0, 0], [0, 1, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [
      { kind: 'line', to: [50, 0, 0], label: 'x' },
      { kind: 'line', to: [50, 50, 0], label: 'y' },
    ]);
    const r = await sweepOf([prof], path, 'fixed', 'round');
    expectSolid(r);
    within(r.volume, hand, 1e-3);
    expect(r.faces).toHaveLength(13);
    const corners = r.faces.map((f) => f.origin ?? '').filter((o) => o.startsWith('corner:'));
    expect(corners.sort()).toEqual(['corner:x+y:band', 'corner:x+y:plane:neg', 'corner:x+y:plane:pos']);
    expect(namedFaces(r)).toHaveLength(13);
    verifyHistory(s, r, [prof, path], 'round corner');
    s.releaseSync(r.shape);
  });

  it('a twist of 90 degrees over 20 mm keeps the volume: 4 x 4 x 20 = 320 mm^3', async () => {
    const prof = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 4, 4));
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 20], label: 'z' }]);
    const r = await sweepOf([prof], path, 'fixed', 'mitre', { twist: Math.PI / 2 });
    expectSolid(r);
    within(r.volume, 320, 1e-3);
    s.releaseSync(r.shape);
  });

  it('a profile with a hole: (40 x 40 - 10 x 10) * 20 = 30000 mm^3, with the hole walls named by the hole', async () => {
    const outer = rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 40, 40);
    const hole = { kind: 'path' as const, start: [-5, -5] as const, segments: [
      { kind: 'line' as const, to: [5, -5] as const, label: 'h0' },
      { kind: 'line' as const, to: [5, 5] as const, label: 'h1' },
      { kind: 'line' as const, to: [-5, 5] as const, label: 'h2' },
      { kind: 'line' as const, to: [-5, -5] as const, label: 'h3' },
    ] };
    const prof = await profileToken({ ...outer, holes: [hole] });
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 20], label: 'z' }]);
    const r = await sweepOf([prof], path, 'fixed', 'mitre');
    expectSolid(r);
    within(r.volume, 30000, 1e-6);
    expect(r.faces).toHaveLength(10);
    const names = namedFaces(r).sort();
    expect(names).toEqual(expect.arrayContaining(['cap:end', 'cap:start', 'hole1:lat:h0/z', 'hole1:lat:h1/z', 'hole1:lat:h2/z', 'hole1:lat:h3/z', 'lat:a/z', 'lat:b/z', 'lat:c/z', 'lat:d/z']));
    expect(names.filter((n) => n.startsWith('hole1:lat:'))).toHaveLength(4);
    expect(names.filter((n) => n.startsWith('lat:'))).toHaveLength(4);
    s.releaseSync(r.shape);
  });

  it('two profiles side by side give two solids, each of 2500 mm^3, and the names say which profile', async () => {
    const p0 = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5, ['a', 'b', 'c', 'd']));
    const p1 = await profileToken(rect([30, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5, ['a', 'b', 'c', 'd']));
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 50], label: 'z' }]);
    const r = await sweepOf([p0, p1], path, 'fixed', 'mitre');
    expectSolid(r, 2);
    within(r.volume, 5000, 1e-6);
    expect(namedFaces(r).filter((n) => n.startsWith('p0:'))).toHaveLength(6);
    expect(namedFaces(r).filter((n) => n.startsWith('p1:'))).toHaveLength(6);
    s.releaseSync(r.shape);
  });
});

describe('sweep: refusals (typed errors, nothing left behind)', () => {
  it('a path that crosses itself is SELF_INTERSECTING_PATH', async () => {
    const before = s.stats();
    const err = await failure(() =>
      s.run(pathOp([0, 0, 0], [
        { kind: 'line', to: [50, 0, 0] },
        { kind: 'line', to: [50, 50, 0] },
        { kind: 'line', to: [25, -25, 0] },
      ]), []),
    );
    expect(err.reason).toBe('SELF_INTERSECTING_PATH');
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.feature).toBe('path');
    expect(s.stats()).toEqual(before);
  });

  it('a path that folds back on itself is SELF_INTERSECTING_PATH', async () => {
    const err = await failure(() => s.run(pathOp([0, 0, 0], [{ kind: 'line', to: [50, 0, 0] }, { kind: 'line', to: [20, 0, 0] }]), []));
    expect(err.reason).toBe('SELF_INTERSECTING_PATH');
  });

  it('a path that closes on its start is SELF_INTERSECTING_PATH', async () => {
    const err = await failure(() =>
      s.run(pathOp([0, 0, 0], [
        { kind: 'line', to: [10, 0, 0] },
        { kind: 'line', to: [10, 10, 0] },
        { kind: 'line', to: [0, 0, 0] },
      ]), []),
    );
    expect(err.reason).toBe('SELF_INTERSECTING_PATH');
  });

  it('a zero-length segment is DEGENERATE_GEOMETRY and names the segment', async () => {
    const err = await failure(() => s.run(pathOp([0, 0, 0], [{ kind: 'line', to: [0, 0, 0], label: 'nothing' }]), []));
    expect(err.reason).toBe('DEGENERATE_GEOMETRY');
    expect(err.message).toContain('nothing');
  });

  it('a NaN coordinate is INVALID_INPUT, not a NaN geometry', async () => {
    const err = await failure(() => s.run(pathOp([0, Number.NaN, 0], [{ kind: 'line', to: [10, 0, 0] }]), []));
    expect(err.code).toBe('INVALID_INPUT');
  });

  it('a bend tighter than the profile is BEND_TOO_TIGHT', async () => {
    const prof = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [
      { kind: 'line', to: [0, 0, 30], label: 'stem' },
      { kind: 'arc', via: [3 - 3 * Math.SQRT1_2, 0, 30 + 3 * Math.SQRT1_2], to: [3, 0, 33], label: 'bend' },
    ]);
    const err = await failure(() => sweepOf([prof], path, 'fixed', 'mitre'));
    expect(err.reason).toBe('BEND_TOO_TIGHT');
    expect(err.message).toContain('bend');
    expect(s.stats().liveHandles).toBeGreaterThan(0);
  });

  it('a profile not on the path start is INVALID_INPUT', async () => {
    const prof = await profileToken(rect([0, 0, 5], [0, 0, 1], [1, 0, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 50] }]);
    const err = await failure(() => sweepOf([prof], path, 'fixed', 'mitre'));
    expect(err.code).toBe('INVALID_INPUT');
    expect(err.message).toContain('not on the path start');
  });

  it('an upright profile along the up direction is DEGENERATE_GEOMETRY', async () => {
    const prof = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 50] }]);
    const err = await failure(() => sweepOf([prof], path, 'upright', 'mitre'));
    expect(err.reason).toBe('DEGENERATE_GEOMETRY');
  });

  it('a twist with another orientation, or along a bend, is refused', async () => {
    const prof = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 4, 4));
    const line = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 20] }]);
    const follow = await failure(() => sweepOf([prof], line, 'follow', 'mitre', { twist: 1 }));
    expect(follow.code).toBe('INVALID_INPUT');
    const bent = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 20] }, { kind: 'line', to: [20, 0, 20] }]);
    const twisted = await failure(() => sweepOf([prof], bent, 'fixed', 'mitre', { twist: 1 }));
    expect(twisted.reason).toBe('UNSUPPORTED_OPERATION');
  });

  it('an unknown orientation, such as the parallel mode, is refused', async () => {
    const prof = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 4, 4));
    const line = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 20] }]);
    const err = await failure(() => s.run({ op: 'sweep', orientation: 'parallel', corner: 'mitre' } as never, [prof, line]));
    expect(err.code).toBe('INVALID_INPUT');
  });

  it('two profiles that touch are OVERLAPPING_PROFILES', async () => {
    const p0 = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5));
    const p1 = await profileToken(rect([10, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 50] }]);
    const err = await failure(() => sweepOf([p0, p1], path, 'fixed', 'mitre'));
    expect(err.reason).toBe('OVERLAPPING_PROFILES');
  });

  it('after a refusal the session still sweeps', async () => {
    const prof = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 50] }]);
    const r = await sweepOf([prof], path, 'fixed', 'mitre');
    within(r.volume, 2500, 1e-6);
    s.releaseSync(r.shape);
  });
});

describe('sweep: memory', () => {
  it('repeating the same sweep 50 times leaves the live handle and token counts where they started', async () => {
    const prof = await profileToken(rect([0, 0, 0], [0, 0, 1], [1, 0, 0], 10, 5));
    const path = await pathToken([0, 0, 0], [{ kind: 'line', to: [0, 0, 50] }]);
    const warm = await sweepOf([prof], path, 'fixed', 'round');
    s.releaseSync(warm.shape);
    const base = s.stats();
    for (let i = 0; i < 50; i++) {
      const r = await sweepOf([prof], path, 'fixed', 'round');
      s.releaseSync(r.shape);
      expect(s.stats(), `after sweep ${i + 1}`).toEqual(base);
    }
    // Refusals release too.
    for (let i = 0; i < 20; i++) {
      await failure(() => s.run(pathOp([0, 0, 0], [{ kind: 'line', to: [50, 0, 0] }, { kind: 'line', to: [20, 0, 0] }]), []));
      expect(s.stats()).toEqual(base);
    }
    s.releaseSync(prof);
    s.releaseSync(path);
  });
});

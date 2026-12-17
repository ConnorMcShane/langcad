/**
 * Shortest distance between two picked shapes, exact on the real kernel. Every expected value is written out in closed
 * form. Block 60 x 40 x 10 (x -30..30, y -20..20, z 0..10), with a hole of diameter 12 at (15, 0) unless a case says
 * otherwise. Hand values: hole wall to the side face x = 30 is 30 - (15 + 6) = 9; two hole walls are 30 - 12 = 18 apart;
 * two blocks 10 mm apart in x are 10; touching faces are 0; a vertex at (40, -5, 10) to the straight edge y = -20, z = 10
 * (x -30..30) reaches the end (30, -20, 10): sqrt(10^2 + 15^2) = sqrt(325), not the 15 of its extension.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { close, rectProfile } from './helpers.js';
import type { ShapeToken } from '../src/contract.js';
import type { PlanarProfile, SubKind, SubMeasure } from '../src/types.js';

let s: KernelSession;

/** Every sub-shape of one kind, read by index until the body has no more. */
function allSubs(token: ShapeToken, kind: SubKind): { index: number; m: SubMeasure }[] {
  const out: { index: number; m: SubMeasure }[] = [];
  for (let index = 0; index < 64; index++) {
    try {
      out.push({ index, m: s.measure(token, kind, index) });
    } catch (e) {
      if (e instanceof KernelError) break;
      throw e;
    }
  }
  return out;
}

/** A block from a profile, extruded 10 mm up from z 0. */
async function block(profile: PlanarProfile): Promise<ShapeToken> {
  const f = await s.run({ op: 'profileFace', profile }, []);
  return (await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 10 } }, [f.shape])).shape;
}

const holed = (...centres: [number, number][]): PlanarProfile => ({
  ...rectProfile(-30, -20, 60, 40),
  holes: centres.map((c) => ({ kind: 'circle' as const, center: c, radius: 6 })),
});

beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

describe('distance: the exact shortest distance between two picked shapes', () => {
  it('a hole wall to the side face x = 30 is 9 mm (not the 15 mm from the axis)', async () => {
    const t = await block(holed([15, 0]));
    const wall = allSubs(t, 'face').find((f) => f.m.kind === 'face' && f.m.surface.kind === 'cylinder')!;
    const side = allSubs(t, 'face').find((f) => f.m.kind === 'face' && f.m.surface.kind === 'plane' && Math.abs(f.m.centre[0] - 30) < 1e-6)!;
    close(s.distance(t, 'face', wall.index, t, 'face', side.index), 9, 1e-9);
  });

  it('two hole walls, centres 30 mm apart and radius 6, are 18 mm apart', async () => {
    const t = await block(holed([15, 0], [-15, 0]));
    const walls = allSubs(t, 'face').filter((f) => f.m.kind === 'face' && f.m.surface.kind === 'cylinder');
    expect(walls).toHaveLength(2);
    close(s.distance(t, 'face', walls[0]!.index, t, 'face', walls[1]!.index), 18, 1e-9);
  });

  it('two bodies 10 mm apart in x: the side faces are 10 mm apart, across bodies', async () => {
    const a = await block(holed());
    const b = await block(rectProfile(40, -5, 10, 10));
    const sideA = allSubs(a, 'face').find((f) => f.m.kind === 'face' && f.m.surface.kind === 'plane' && Math.abs(f.m.centre[0] - 30) < 1e-6)!;
    const sideB = allSubs(b, 'face').find((f) => f.m.kind === 'face' && f.m.surface.kind === 'plane' && Math.abs(f.m.centre[0] - 40) < 1e-6)!;
    close(s.distance(a, 'face', sideA.index, b, 'face', sideB.index), 10, 1e-9);
  });

  it('touching faces (two blocks sharing the plane x = 30) are 0 mm apart', async () => {
    const a = await block(holed());
    const b = await block(rectProfile(30, -5, 10, 10));
    const sideA = allSubs(a, 'face').find((f) => f.m.kind === 'face' && f.m.surface.kind === 'plane' && Math.abs(f.m.centre[0] - 30) < 1e-6)!;
    const sideB = allSubs(b, 'face').find((f) => f.m.kind === 'face' && f.m.surface.kind === 'plane' && Math.abs(f.m.centre[0] - 30) < 1e-6)!;
    close(s.distance(a, 'face', sideA.index, b, 'face', sideB.index), 0, 1e-9);
  });

  it('a vertex beside the end of a straight edge is the distance to the end, not to the extension', async () => {
    const a = await block(holed());
    const b = await block(rectProfile(40, -5, 10, 10));
    const edge = allSubs(a, 'edge').find((e) => e.m.kind === 'edge' && e.m.curve.kind === 'line' && Math.abs(e.m.midpoint[1] + 20) < 1e-6 && Math.abs(e.m.midpoint[2] - 10) < 1e-6)!;
    const vertex = allSubs(b, 'vertex').find((v) => v.m.kind === 'vertex' && Math.abs(v.m.point[0] - 40) < 1e-6 && Math.abs(v.m.point[1] + 5) < 1e-6 && Math.abs(v.m.point[2] - 10) < 1e-6)!;
    close(s.distance(b, 'vertex', vertex.index, a, 'edge', edge.index), Math.sqrt(325), 1e-9);
  });

  it('two faces of a regular hexagonal prism: adjacent faces touch (0), opposite faces are 2 apothems apart', async () => {
    const R = 20;
    const pts: [number, number][] = [0, 1, 2, 3, 4, 5].map((k) => [R * Math.cos((k * Math.PI) / 3), R * Math.sin((k * Math.PI) / 3)]);
    const hex: PlanarProfile = {
      frame: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
      outer: {
        kind: 'path',
        start: pts[0]!,
        segments: [...pts.slice(1), pts[0]!].map((to) => ({ kind: 'line' as const, to })),
      },
    };
    const t = await block(hex);
    const planes = allSubs(t, 'face').filter((f) => f.m.kind === 'face' && f.m.surface.kind === 'plane' && Math.abs(f.m.normal[2]) < 1e-9);
    expect(planes).toHaveLength(6);
    const apothem = R * Math.cos(Math.PI / 6);
    // Face k and face k+3 are opposite; face k and face k+1 share an edge.
    const byNormal = (k: number) => {
      // The side between vertices k and k+1 has its normal at the middle angle, 30 + 60 k degrees.
      const n = ((30 + 60 * k) * Math.PI) / 180;
      return planes.find((f) => f.m.kind === 'face' && Math.abs(f.m.normal[0] - Math.cos(n)) < 1e-6 && Math.abs(f.m.normal[1] - Math.sin(n)) < 1e-6)!;
    };
    close(s.distance(t, 'face', byNormal(0).index, t, 'face', byNormal(3).index), 2 * apothem, 1e-6);
    close(s.distance(t, 'face', byNormal(0).index, t, 'face', byNormal(1).index), 0, 1e-9);
  });
});

/**
 * Operation history on the real kernel. Each test names the input face or edge by its geometry (from
 * describe), then checks its relation in the output: same, modified, generated or deleted. Every input
 * sub-shape must have at least one relation; the kernel itself refuses results that break this.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { close, rectProfile, relationsByInput } from './helpers.js';
import type { HistoryMapping, KernelResult, OutSubshape, ShapeToken } from '../src/contract.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

type Rel = HistoryMapping['relation'];

/** Mappings whose `from` is this input sub-shape, optionally with one relation. */
function mapsOf(r: KernelResult, input: number, kind: 'face' | 'edge', index: number, rel?: Rel): HistoryMapping[] {
  return r.history.filter(
    (m) => m.from.input === input && m.from.kind === kind && m.from.index === index && (rel === undefined || m.relation === rel),
  );
}

/** Every input face and edge of the given input has at least one mapping. */
/**
 * Every input face and edge of the given input has a relation that is not contradictory, and the history names
 * no sub-shape the input does not have. A 'deleted' relation counts only with no same or modified beside it.
 */
function everyInputAccounted(r: KernelResult, input: number, faces: number, edges: number): void {
  const rel = relationsByInput(r.history);
  const check = (kind: 'face' | 'edge', count: number) => {
    for (let i = 0; i < count; i++) {
      const set = rel.get(`${input}:${kind}:${i}`);
      expect(set, `input ${input} ${kind} ${i} has no relation`).toBeDefined();
      expect(set!.size, `input ${input} ${kind} ${i}`).toBeGreaterThan(0);
      expect(set!.has('deleted') && (set!.has('same') || set!.has('modified')), `input ${input} ${kind} ${i} is deleted and kept`).toBe(false);
    }
  };
  check('face', faces);
  check('edge', edges);
  for (const key of rel.keys()) {
    const [i, kind, index] = key.split(':');
    const limit = kind === 'face' ? faces : edges;
    if (Number(i) === input) expect(Number(index) < limit, `history names ${kind} ${index} of input ${input}, which has ${limit}`).toBe(true);
  }
}

/** Position of the face or edge in `list` that matches the predicate. */
function find(list: OutSubshape[], pred: (x: OutSubshape) => boolean, what: string): number {
  const hit = list.find(pred);
  if (!hit) throw new Error(`no ${what}`);
  return hit.index;
}

const isPlane = (z: number) => (x: OutSubshape) => x.fingerprint.geom === 'plane' && Math.abs(x.fingerprint.centroid[2] - z) < 1e-6;

/** A 20 x 20 x 10 box, and a cylinder of r = 4, h = 12 moved to the centre (10, 10, -1). */
async function boxAndHoleTool(): Promise<{ box: KernelResult; tool: ShapeToken }> {
  const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
  const c = await s.run({ op: 'cylinder', radius: 4, height: 12 }, []);
  const t = await s.run({ op: 'translate', x: 10, y: 10, z: -1 }, [c.shape]);
  return { box, tool: t.shape };
}

describe('boolean cut (box minus through cylinder)', () => {
  it('sides are same, top and bottom modified, the hole wall is the modified tool face, caps are deleted', async () => {
    const { box, tool } = await boxAndHoleTool();
    const cut = await s.run({ op: 'cut' }, [box.shape, tool]);
    const toolFaces = s.describe(tool).faces;
    everyInputAccounted(cut, 0, 6, 12);
    // The tool cylinder: 3 faces, and 3 edges (two circles and the seam).
    everyInputAccounted(cut, 1, 3, 3);

    const top = find(box.faces, isPlane(10), 'top face');
    const bottom = find(box.faces, isPlane(0), 'bottom face');
    expect(mapsOf(cut, 0, 'face', top, 'modified').length).toBe(1);
    expect(mapsOf(cut, 0, 'face', bottom, 'modified').length).toBe(1);

    for (const side of box.faces.filter((f) => f.fingerprint.geom === 'plane' && f.index !== top && f.index !== bottom)) {
      const same = mapsOf(cut, 0, 'face', side.index, 'same');
      expect(same.length, `side face ${side.index}`).toBe(1);
      expect(same[0]!.to[0]!.kind).toBe('face');
    }

    const lateral = find(toolFaces, (f) => f.fingerprint.geom === 'cylinder', 'tool lateral face');
    expect(mapsOf(cut, 1, 'face', lateral, 'modified').length).toBe(1);
    const caps = toolFaces.filter((f) => f.fingerprint.geom === 'plane').map((f) => f.index);
    for (const cap of caps) expect(mapsOf(cut, 1, 'face', cap, 'deleted').length).toBe(1);
    expect(cut.faces.length).toBe(7);
  });

  it('a cut through the top face splits it: one input face becomes two result faces', async () => {
    const box = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const slot0 = await s.run({ op: 'box', x: 30, y: 4, z: 30 }, []);
    const slot = await s.run({ op: 'translate', x: -5, y: 8, z: -10 }, [slot0.shape]);
    const cut = await s.run({ op: 'cut' }, [box.shape, slot.shape]);
    const top = find(box.faces, isPlane(10), 'top face');
    const pieces = mapsOf(cut, 0, 'face', top, 'modified');
    expect(pieces.length).toBe(1);
    expect(pieces[0]!.to.length).toBe(2);
    for (const t of pieces[0]!.to) expect(t.kind).toBe('face');
    close(s.properties(cut.shape).volume, 4000 - 20 * 4 * 10, 1e-9);
  });

  it('a cut that misses everything keeps every face same and reports nothing modified', async () => {
    const box = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const far0 = await s.run({ op: 'box', x: 2, y: 2, z: 2 }, []);
    const far = await s.run({ op: 'translate', x: 50, y: 50, z: 50 }, [far0.shape]);
    const cut = await s.run({ op: 'cut' }, [box.shape, far.shape]);
    for (let i = 0; i < 6; i++) expect(mapsOf(cut, 0, 'face', i, 'same').length).toBe(1);
    expect(cut.history.filter((m) => m.relation === 'modified' && m.from.input === 0).length).toBe(0);
  });
});

describe('boolean fuse', () => {
  it('two overlapping cubes: every input face is accounted for on both inputs', async () => {
    const a = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const b0 = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const b = await s.run({ op: 'translate', x: 5, y: 5, z: 5 }, [b0.shape]);
    const u = await s.run({ op: 'fuse' }, [a.shape, b.shape]);
    everyInputAccounted(u, 0, 6, 12);
    everyInputAccounted(u, 1, 6, 12);
    expect(u.history.some((m) => m.relation === 'generated' && m.to.some((t) => t.kind === 'edge'))).toBe(true);
  });
});

describe('fillet and chamfer', () => {
  it('fillet of a vertical edge: the edge is generated into a cylinder face, neighbours are modified', async () => {
    const b = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const e = find(b.edges, (x) => Math.abs(x.fingerprint.centroid[0] - 20) < 1e-6 && Math.abs(x.fingerprint.centroid[1] - 20) < 1e-6 && Math.abs((x.fingerprint.length ?? 0) - 10) < 1e-6, 'vertical edge');
    const f = await s.run({ op: 'fillet', radius: 2, edges: [{ input: 0, kind: 'edge', index: e }] }, [b.shape]);
    const gen = mapsOf(f, 0, 'edge', e, 'generated');
    expect(gen.length).toBe(1);
    expect(f.faces[gen[0]!.to[0]!.index]!.fingerprint.geom).toBe('cylinder');
    // The two faces meeting at the filleted edge are trimmed, so they are modified.
    const xFace = find(b.faces, (x) => x.fingerprint.geom === 'plane' && Math.abs(x.fingerprint.centroid[0] - 20) < 1e-6, 'x=20 face');
    const yFace = find(b.faces, (x) => x.fingerprint.geom === 'plane' && Math.abs(x.fingerprint.centroid[1] - 20) < 1e-6, 'y=20 face');
    expect(mapsOf(f, 0, 'face', xFace, 'modified').length).toBe(1);
    expect(mapsOf(f, 0, 'face', yFace, 'modified').length).toBe(1);
    everyInputAccounted(f, 0, 6, 12);
  });

  it('chamfer of a vertical edge generates one planar face from that edge', async () => {
    const b = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const e = find(b.edges, (x) => Math.abs(x.fingerprint.centroid[0] - 20) < 1e-6 && Math.abs(x.fingerprint.centroid[1] - 20) < 1e-6 && Math.abs((x.fingerprint.length ?? 0) - 10) < 1e-6, 'vertical edge');
    const c = await s.run({ op: 'chamfer', distance: 1, edges: [{ input: 0, kind: 'edge', index: e }] }, [b.shape]);
    const gen = mapsOf(c, 0, 'edge', e, 'generated');
    expect(gen.length).toBe(1);
    expect(c.faces[gen[0]!.to[0]!.index]!.fingerprint.geom).toBe('plane');
    everyInputAccounted(c, 0, 6, 12);
  });
});

describe('extrude: which profile segment made which side face', () => {
  it('each profile segment is generated into one lateral face labelled with its segment label', async () => {
    const profile = {
      ...rectProfile(0, 0, 8, 5),
      outer: {
        kind: 'path' as const,
        start: [0, 0] as const,
        segments: [
          { kind: 'line' as const, to: [8, 0] as const, label: 'e0' },
          { kind: 'line' as const, to: [8, 5] as const, label: 'e1' },
          { kind: 'line' as const, to: [0, 5] as const, label: 'e2' },
          { kind: 'line' as const, to: [0, 0] as const, label: 'e3' },
        ],
      },
    };
    const f = await s.run({ op: 'profileFace', profile }, []);
    const e = await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 3 } }, [f.shape]);
    const sides = e.faces.filter((x) => x.origin?.startsWith('lat:'));
    expect(sides.map((x) => x.origin).sort()).toEqual(['lat:e0', 'lat:e1', 'lat:e2', 'lat:e3']);
    expect(e.faces.find((x) => x.origin === 'cap:bottom')).toBeDefined();
    expect(e.faces.find((x) => x.origin === 'cap:top')).toBeDefined();
    // The profile's edges each generate exactly one face.
    for (let edge = 0; edge < 4; edge++) {
      const gen = mapsOf(e, 0, 'edge', edge, 'generated');
      expect(gen.length, `profile edge ${edge}`).toBe(1);
      expect(gen[0]!.to.length).toBe(1);
    }
    // OCCT reports the profile face three ways. It is `modified` onto the bottom cap (firstShape), and
    // `generated` onto the top cap (lastShape) and onto the solid. The bottom cap is also `same` by
    // IsSame, because the sweep reuses the profile's surface. Assert each relation by its origin.
    const bottomCap = mapsOf(e, 0, 'face', 0, 'modified');
    expect(bottomCap.length).toBe(1);
    expect(e.faces[bottomCap[0]!.to[0]!.index]!.origin).toBe('cap:bottom');
    const faceGen = mapsOf(e, 0, 'face', 0, 'generated').filter((m) => m.to.some((t) => t.kind === 'face'));
    expect(faceGen.length).toBe(1);
    expect(e.faces[faceGen[0]!.to[0]!.index]!.origin).toBe('cap:top');
  });

  it('a full revolve generates the solid from the profile face and one face per segment', async () => {
    const profile = {
      frame: { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 1, 0] as const },
      outer: {
        kind: 'path' as const,
        start: [2, 0] as const,
        segments: [
          { kind: 'line' as const, to: [4, 0] as const, label: 'bottom' },
          { kind: 'line' as const, to: [4, 5] as const, label: 'outer' },
          { kind: 'line' as const, to: [2, 5] as const, label: 'top' },
          { kind: 'line' as const, to: [2, 0] as const, label: 'inner' },
        ],
      },
    };
    const f = await s.run({ op: 'profileFace', profile }, []);
    const r = await s.run({ op: 'revolve', origin: [0, 0, 0], direction: [0, 0, 1], angle: 2 * Math.PI }, [f.shape]);
    expect(mapsOf(r, 0, 'face', 0, 'generated').some((m) => m.to.some((t) => t.kind === 'solid'))).toBe(true);
    for (let edge = 0; edge < 4; edge++) expect(mapsOf(r, 0, 'edge', edge, 'generated').length).toBe(1);
    expect(['bottom', 'outer', 'top', 'inner'].every((l) => r.faces.some((x) => x.origin === `lat:${l}`))).toBe(true);
  });
});

describe('partial revolve caps', () => {
  it('the profile face is modified onto the start cap and generated onto the end cap, by angle', async () => {
    const profile = {
      frame: { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 1, 0] as const },
      outer: {
        kind: 'path' as const,
        start: [2, 0] as const,
        segments: [
          { kind: 'line' as const, to: [4, 0] as const, label: 'bottom' },
          { kind: 'line' as const, to: [4, 5] as const, label: 'outer' },
          { kind: 'line' as const, to: [2, 5] as const, label: 'top' },
          { kind: 'line' as const, to: [2, 0] as const, label: 'inner' },
        ],
      },
    };
    const f = await s.run({ op: 'profileFace', profile }, []);
    const r = await s.run({ op: 'revolve', origin: [0, 0, 0], direction: [0, 0, 1], angle: Math.PI / 2 }, [f.shape]);
    // Pappus: area 10 times the centroid's path length 3 * (pi/2) gives 15 pi.
    close(s.properties(r.shape).volume, 15 * Math.PI, 1e-9);
    expect(r.faces.length).toBe(6);
    // The start cap lies at the profile (y = 0); the end cap lies at 90 degrees (x = 0, y = 3).
    const start = mapsOf(r, 0, 'face', 0, 'modified');
    expect(start.length).toBe(1);
    const startCap = r.faces[start[0]!.to[0]!.index]!;
    expect(startCap.origin).toBe('cap:bottom');
    close(startCap.fingerprint.centroid[1], 0, 0, 1e-9);
    const end = mapsOf(r, 0, 'face', 0, 'generated').filter((m) => m.to.some((t) => t.kind === 'face'));
    expect(end.length).toBe(1);
    const endCap = r.faces[end[0]!.to[0]!.index]!;
    expect(endCap.origin).toBe('cap:top');
    close(endCap.fingerprint.centroid[0], 0, 0, 1e-9);
    close(endCap.fingerprint.centroid[1], 3, 1e-9);
    everyInputAccounted(r, 0, 1, 4);
  });
});

describe('unify', () => {
  it('two fused cubes with a coplanar seam: the join merges the coplanar faces (12 input faces -> 6), the seam is deleted', async () => {
    const a = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const b0 = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const b = await s.run({ op: 'translate', x: 10, y: 0, z: 0 }, [b0.shape]);
    // The join unifies the faces of one plane (OCCT unifySameDomain), so the result has 6 faces, not 10.
    const fused = await s.run({ op: 'fuse' }, [a.shape, b.shape]);
    expect(fused.faces.length).toBe(6);
    close(s.properties(fused.shape).volume, 2000, 1e-9);
    expect(s.properties(fused.shape).valid).toBe(true);

    // The two top faces (z = 10, 100 mm^2 each in the cubes) merge into one 200 mm^2 face: both map to the same result face.
    const topA = a.faces.findIndex((f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[2] - 10) < 1e-6);
    const topB = b.faces.findIndex((f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[2] - 10) < 1e-6);
    const targetA = mapsOf(fused, 0, 'face', topA).filter((m) => m.relation !== 'deleted');
    const targetB = mapsOf(fused, 1, 'face', topB).filter((m) => m.relation !== 'deleted');
    expect(targetA).toHaveLength(1);
    expect(targetB).toHaveLength(1);
    expect(targetA[0]!.to[0]!.index).toBe(targetB[0]!.to[0]!.index);
    close(fused.faces[targetA[0]!.to[0]!.index]!.fingerprint.area ?? Number.NaN, 200, 1e-9);

    // The touching faces (x = 10) are inside the join and are deleted; so are the four seam edges on them.
    const touchA = a.faces.findIndex((f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[0] - 10) < 1e-6);
    const touchB = b.faces.findIndex((f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[0] - 10) < 1e-6);
    expect(mapsOf(fused, 0, 'face', touchA, 'deleted')).toHaveLength(1);
    expect(mapsOf(fused, 1, 'face', touchB, 'deleted')).toHaveLength(1);
    const seams = a.edges.filter((e) => Math.abs(e.fingerprint.centroid[0] - 10) < 1e-6);
    expect(seams.length).toBe(4);
    for (const seam of seams) {
      close(seam.fingerprint.length ?? 0, 10, 1e-9);
      expect(mapsOf(fused, 0, 'edge', seam.index, 'deleted').length, `seam edge ${seam.index}`).toBe(1);
    }
  });

  /** A block of 20 x 10 x 5 with a tower of 10 x 10 x 10 on its left half, and a box over that half from z = 5 up: cut away, the tower ends level with the block. */
  const towerCut = async (unify?: boolean) => {
    const low = await s.run({ op: 'box', x: 20, y: 10, z: 5 }, []);
    const tall = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const step = await s.run({ op: 'fuse' }, [low.shape, tall.shape]);
    const box = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const tool = await s.run({ op: 'translate', x: 0, y: 0, z: 5 }, [box.shape]);
    return { step, tool, cut: await s.run({ op: 'cut', ...(unify === undefined ? {} : { unify }) }, [step.shape, tool.shape]) };
  };

  it('a cut that ends level with the face beside it leaves one face, and both faces it came from map to it', async () => {
    const { step, tool, cut } = await towerCut();
    // Flat, at z = 5 and looking up or down: a wall can have its middle at that height too.
    const level = (f: OutSubshape): boolean => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[2] - 5) < 1e-6 && Math.abs(f.fingerprint.axis?.[2] ?? 0) > 0.99;
    expect(cut.faces.length).toBe(6);
    close(s.properties(cut.shape).volume, 1000, 1e-9);
    expect(s.properties(cut.shape).valid).toBe(true);
    const top = find(cut.faces, level, 'top face');
    close(cut.faces[top]!.fingerprint.area ?? Number.NaN, 200, 1e-9);
    // The ledge beside the tower, and the underside of the tool that made the new floor.
    const ledge = find(step.faces, level, 'ledge');
    const under = find(tool.faces, level, 'underside of the tool');
    for (const [input, index] of [[0, ledge], [1, under]] as const) expect(mapsOf(cut, input, 'face', index).flatMap((m) => m.to.map((t) => t.index)), `input ${input}`).toEqual([top]);
    everyInputAccounted(cut, 0, step.faces.length, step.edges.length);
  });

  it('kept apart when asked, as cuts were before', async () => {
    expect((await towerCut(false)).cut.faces.length).toBe(7);
  });

  it('two parts of a face that a cut leaves with a gap between them stay two faces', async () => {
    const block = await s.run({ op: 'box', x: 30, y: 10, z: 10 }, []);
    const box = await s.run({ op: 'box', x: 10, y: 10, z: 10 }, []);
    const slot = await s.run({ op: 'translate', x: 10, y: 0, z: 5 }, [box.shape]);
    const cut = await s.run({ op: 'cut' }, [block.shape, slot.shape]);
    expect(cut.faces.filter((f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[2] - 10) < 1e-6)).toHaveLength(2);
  });
});

describe('shell', () => {
  it('removing the top face: OCCT reports it modified onto the wall rim in the same plane, not deleted', async () => {
    const b = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const top = find(b.faces, isPlane(10), 'top face');
    const sh = await s.run({ op: 'shell', thickness: 1, faces: [{ input: 0, kind: 'face', index: top }] }, [b.shape]);
    expect(mapsOf(sh, 0, 'face', top, 'deleted').length).toBe(0);
    const rim = mapsOf(sh, 0, 'face', top, 'modified');
    expect(rim.length).toBe(1);
    const target = sh.faces[rim[0]!.to[0]!.index]!;
    // The rim is the 20 x 20 top minus the 18 x 18 opening: in the plane z = 10, area 400 - 324 = 76.
    expect(target.fingerprint.geom).toBe('plane');
    expect(target.fingerprint.centroid[2]).toBeCloseTo(10, 6);
    expect(target.fingerprint.area).toBeCloseTo(76, 6);
    // Volume is the 20 x 20 x 10 box minus the inner 18 x 18 x 9 cavity: 4000 - 2916.
    close(s.properties(sh.shape).volume, 1084, 1e-9);
    everyInputAccounted(sh, 0, 6, 12);
  });
});

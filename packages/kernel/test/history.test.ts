/**
 * Operation history on the real kernel. Each test names the input face or edge by its geometry (from
 * describe), then checks its relation in the output: same, modified, generated or deleted. Every input
 * sub-shape must have at least one relation; the kernel itself refuses results that break this.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { close, rectProfile } from './helpers.js';
import type { HistoryMapping, KernelResult, OutSubshape, ShapeToken, SubshapeAddr } from '../src/contract.js';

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
function everyInputAccounted(r: KernelResult, input: number, faces: number, edges: number): void {
  for (let i = 0; i < faces; i++) expect(mapsOf(r, input, 'face', i).length, `input ${input} face ${i}`).toBeGreaterThan(0);
  for (let i = 0; i < edges; i++) expect(mapsOf(r, input, 'edge', i).length, `input ${input} edge ${i}`).toBeGreaterThan(0);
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
    everyInputAccounted(cut, 1, 3, 2);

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
    // The bottom cap is the profile face, modified; the top cap is generated from it.
    expect(mapsOf(e, 0, 'face', 0, 'modified').length).toBe(1);
    expect(mapsOf(e, 0, 'face', 0, 'generated').length).toBe(1);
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

describe('shell', () => {
  it('removing the top face deletes it; the other faces are modified into the walls', async () => {
    const b = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const top = find(b.faces, isPlane(10), 'top face');
    const sh = await s.run({ op: 'shell', thickness: 1, faces: [{ input: 0, kind: 'face', index: top }] }, [b.shape]);
    expect(mapsOf(sh, 0, 'face', top, 'deleted').length).toBe(1);
    everyInputAccounted(sh, 0, 6, 12);
  });
});

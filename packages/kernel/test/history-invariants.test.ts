/**
 * History invariants across every operation. Each result is checked against the geometry of its inputs and
 * outputs (see verifyHistory): completeness, no input both deleted and kept, same means the same geometry,
 * deleted means the geometry is really gone from the result.
 *
 * Why this exists: OCCT's fillet and chamfer IsDeleted is face-oriented. For edges it reports every
 * edge the builder did not split as deleted, including edges that are still in the result unchanged. The
 * decoder drops those claims (see history.ts); these tests keep that from regressing and check the rest.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { close, verifyHistory, relationsByInput } from './helpers.js';
import type { OutSubshape, ShapeToken, KernelResult } from '../src/contract.js';

let s: KernelSession;
beforeAll(async () => {
  s = await KernelSession.create();
});
afterAll(() => s.disposeSync());

const edgeAt = (list: OutSubshape[], pred: (e: OutSubshape) => boolean, what: string): number => {
  const hit = list.find(pred);
  if (!hit) throw new Error(`no edge: ${what}`);
  return hit.index;
};
const onLine = (x: number, y: number, z: number) => (e: OutSubshape) =>
  e.fingerprint.geom === 'line' && [e.fingerprint.centroid[0]! - x, e.fingerprint.centroid[1]! - y, e.fingerprint.centroid[2]! - z].every((d) => Math.abs(d) < 1e-6);

/** Positions of the edges the history says were deleted, from the input with the given position. */
const deletedEdges = (r: KernelResult, input = 0): number[] =>
  r.history.filter((m) => m.relation === 'deleted' && m.from.kind === 'edge' && m.from.input === input).map((m) => m.from.index).sort((a, b) => a - b);

const box = async (x: number, y: number, z: number): Promise<ShapeToken> => (await s.run({ op: 'box', x, y, z }, [])).shape;

describe('fillet and chamfer: deleted is only for edges that are gone', () => {
  it('a single filleted edge: its neighbours are not deleted, and it is generated and deleted', async () => {
    const b = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const target = edgeAt(b.edges, onLine(20, 20, 5), 'vertical edge at (20,20)');
    const f = await s.run({ op: 'fillet', radius: 2, edges: [{ input: 0, kind: 'edge', index: target }] }, [b.shape]);
    verifyHistory(s, f, [b.shape], 'fillet one edge');
    expect(deletedEdges(f)).toEqual([target]);
    const rels = [...relationsByInput(f.history).get(`0:edge:${target}`)!].sort();
    expect(rels).toEqual(['deleted', 'generated']);
    // The edges that stay in place are reported same, not deleted.
    for (const e of b.edges.filter((x) => x.index !== target)) {
      const r = relationsByInput(f.history).get(`0:edge:${e.index}`)!;
      expect(r.has('deleted'), `edge ${e.index} kept by the fillet`).toBe(false);
    }
  });

  it('three edges meeting at a corner: exactly those three are deleted, and the volume is the corner removal', async () => {
    const b = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const corner = [onLine(0, 0, 5), onLine(10, 0, 0), onLine(0, 10, 0)].map((p, i) => edgeAt(b.edges, p, `corner edge ${i}`));
    const f = await s.run({ op: 'fillet', radius: 1.5, edges: corner.map((index) => ({ input: 0, kind: 'edge' as const, index })) }, [b.shape]);
    verifyHistory(s, f, [b.shape], 'fillet corner');
    expect(deletedEdges(f)).toEqual([...corner].sort((a, c) => a - c));
    const p = s.properties(f.shape);
    expect(p.valid).toBe(true);
    // Each edge removes at most (1 - pi/4) r^2 L; the three together stay under that bound and are not zero.
    const bound = (1 - Math.PI / 4) * 1.5 * 1.5 * 50;
    expect(p.volume).toBeLessThan(4000);
    expect(p.volume).toBeGreaterThan(4000 - bound);
  });

  it('two chamfered edges sharing a vertex: both deleted, each generates one planar face', async () => {
    const b = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const vertical = edgeAt(b.edges, onLine(20, 20, 5), 'vertical edge');
    const bottom = edgeAt(b.edges, onLine(20, 10, 0), 'bottom edge at x = 20');
    const c = await s.run(
      { op: 'chamfer', distance: 1, edges: [vertical, bottom].map((index) => ({ input: 0, kind: 'edge' as const, index })) },
      [b.shape],
    );
    verifyHistory(s, c, [b.shape], 'chamfer two edges');
    expect(deletedEdges(c)).toEqual([vertical, bottom].sort((a, d) => a - d));
    for (const index of [vertical, bottom]) {
      const gen = c.history.filter((m) => m.relation === 'generated' && m.from.kind === 'edge' && m.from.index === index);
      expect(gen.length).toBe(1);
      expect(c.faces[gen[0]!.to[0]!.index]!.fingerprint.geom).toBe('plane');
    }
  });

  it('a fillet after a cut: the cut\'s deleted tool caps and the fillet\'s deleted edge are each reported once, correctly', async () => {
    const box0 = await box(20, 20, 10);
    const c0 = await s.run({ op: 'cylinder', radius: 4, height: 12 }, []);
    const tool0 = await s.run({ op: 'translate', x: 10, y: 10, z: -1 }, [c0.shape]);
    const cut = await s.run({ op: 'cut' }, [box0, tool0.shape]);
    verifyHistory(s, cut, [box0, tool0.shape], 'cut for fillet');
    const vertical = edgeAt(cut.edges, onLine(0, 0, 5), 'vertical corner edge of the cut body');
    const f = await s.run({ op: 'fillet', radius: 2, edges: [{ input: 0, kind: 'edge', index: vertical }] }, [cut.shape]);
    verifyHistory(s, f, [cut.shape], 'fillet after cut');
    expect(deletedEdges(f)).toEqual([vertical]);
    close(s.properties(f.shape).volume, 4000 - 160 * Math.PI - (1 - Math.PI / 4) * 4 * 10, 1e-6);
  });
});

describe('history invariants across operations', () => {
  it('cut through a hole: caps of the tool are deleted; the box is not', async () => {
    const b = await box(20, 20, 10);
    const c0 = await s.run({ op: 'cylinder', radius: 4, height: 12 }, []);
    const tool = await s.run({ op: 'translate', x: 10, y: 10, z: -1 }, [c0.shape]);
    const r = await s.run({ op: 'cut' }, [b, tool.shape]);
    verifyHistory(s, r, [b, tool.shape], 'cut hole');
    const toolDeleted = r.history.filter((m) => m.relation === 'deleted' && m.from.input === 1 && m.from.kind === 'face');
    expect(toolDeleted.length).toBe(2);
    expect(r.history.some((m) => m.relation === 'deleted' && m.from.input === 0)).toBe(false);
  });

  it('cut that splits a face', async () => {
    const b = await box(20, 20, 10);
    const slot0 = await s.run({ op: 'box', x: 30, y: 4, z: 30 }, []);
    const slot = await s.run({ op: 'translate', x: -5, y: 8, z: -10 }, [slot0.shape]);
    const r = await s.run({ op: 'cut' }, [b, slot.shape]);
    verifyHistory(s, r, [b, slot.shape], 'cut split');
  });

  it('fuse and intersect of overlapping cubes', async () => {
    const a = await box(10, 10, 10);
    const b0 = await box(10, 10, 10);
    const b = (await s.run({ op: 'translate', x: 5, y: 5, z: 5 }, [b0])).shape;
    verifyHistory(s, await s.run({ op: 'fuse' }, [a, b]), [a, b], 'fuse');
    verifyHistory(s, await s.run({ op: 'intersect' }, [a, b]), [a, b], 'intersect');
  });

  it('shell removing the top face', async () => {
    const b = await s.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const top = b.faces.find((f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[2] - 10) < 1e-6)!;
    const sh = await s.run({ op: 'shell', thickness: 1, faces: [{ input: 0, kind: 'face', index: top.index }] }, [b.shape]);
    verifyHistory(s, sh, [b.shape], 'shell');
  });

  it('unify of a fused pair', async () => {
    const a = await box(10, 10, 10);
    const b0 = await box(10, 10, 10);
    const b = (await s.run({ op: 'translate', x: 10, y: 0, z: 0 }, [b0])).shape;
    const fused = await s.run({ op: 'fuse' }, [a, b]);
    verifyHistory(s, await s.run({ op: 'unify' }, [fused.shape]), [fused.shape], 'unify');
  });

  it('extrude of a profile, and translate', async () => {
    const f = await s.run({ op: 'profileFace', profile: { frame: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, outer: { kind: 'path', start: [0, 0], segments: [
      { kind: 'line', to: [8, 0] }, { kind: 'line', to: [8, 5] }, { kind: 'line', to: [0, 5] }, { kind: 'line', to: [0, 0] } ] } } }, []);
    const e = await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 3 } }, [f.shape]);
    verifyHistory(s, e, [f.shape], 'extrude');
    const moved = await s.run({ op: 'translate', x: 5, y: 0, z: 0 }, [e.shape]);
    verifyHistory(s, moved, [e.shape], 'translate');
  });

  it('full and partial revolve', async () => {
    const profile = {
      frame: { origin: [0, 0, 0] as const, xDir: [1, 0, 0] as const, normal: [0, 1, 0] as const },
      outer: { kind: 'path' as const, start: [2, 0] as const, segments: [
        { kind: 'line' as const, to: [4, 0] as const, label: 'bottom' },
        { kind: 'line' as const, to: [4, 5] as const, label: 'outer' },
        { kind: 'line' as const, to: [2, 5] as const, label: 'top' },
        { kind: 'line' as const, to: [2, 0] as const, label: 'inner' },
      ] },
    };
    const f = await s.run({ op: 'profileFace', profile }, []);
    verifyHistory(s, await s.run({ op: 'revolve', origin: [0, 0, 0], direction: [0, 0, 1], angle: 2 * Math.PI }, [f.shape]), [f.shape], 'revolve full');
    verifyHistory(s, await s.run({ op: 'revolve', origin: [0, 0, 0], direction: [0, 0, 1], angle: Math.PI / 2 }, [f.shape]), [f.shape], 'revolve partial');
  });
});

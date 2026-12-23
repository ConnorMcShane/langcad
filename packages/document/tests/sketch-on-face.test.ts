// Sketches on a flat face of a body (P3-07a), on the real kernel (packages/kernel over occt-wasm, in Node).
// Each test would fail without the face plane: before this change a face plane was 'unsupported'.

import { modelMeaning } from '../src/testing/same-model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { addFeature, editFeature, moveFeature, setRollback } from '../src/edit/commands';
import { Regenerator, type RegenResult } from '../src/regen';
import { chooseXAxis, sketchOnFace, resolveFaceForSketch, frameOnFace, type FacePlaneRef, type FaceSketchOffer } from '../src/regen/face-plane';
import { FakeSolver } from '../src/testing/fake-solver';
import { sampleDocument, setParamExpr } from '../src/testing/fixtures';
import { buildGraph, directDependents } from '../src/graph/graph';
import { topoRefTo, type TrackedShape } from '../src/provenance/provenance';
import { migrateDocument } from '../src/schema/migrate';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import { DocumentStore } from '../src/store/document-store';
import type { PlaneFrame, V3 } from '../src/contracts/kernel';
import type { ExtrudeFeature, Feature, Fingerprint, ModelDocument, PlaneRef, SketchFeature, TopoRef } from '../src/schema/types';
import { RealKernel, volumeOf } from './support/real-kernel';

const PI = Math.PI;

let kernel: RealKernel;
const regens: Regenerator[] = [];
const stores: DocumentStore[] = [];

beforeAll(async () => {
  kernel = await RealKernel.create();
});

afterAll(async () => {
  for (const r of regens) await r.dispose();
  for (const s of stores) await s.dispose();
  await kernel.dispose();
});

function newRegen(): Regenerator {
  const regen = new Regenerator({ kernel, solver: new FakeSolver() });
  regens.push(regen);
  return regen;
}

function newStore(document: ModelDocument): DocumentStore {
  const store = new DocumentStore({ kernel, solver: new FakeSolver(), document });
  stores.push(store);
  return store;
}

/** A sketch with one circle, centred at (cx, cy) in its plane. The circle's outer loop is `${id}r`. */
function circleSketch(id: string, plane: PlaneRef, cx: number, cy: number, r: number): SketchFeature {
  return {
    id,
    name: `Sketch ${id}`,
    kind: 'sketch',
    suppressed: false,
    plane,
    entities: [
      { id: `${id}c`, kind: 'point', x: cx, y: cy },
      { id: `${id}r`, kind: 'circle', center: `${id}c`, radius: r },
    ],
    constraints: [],
  };
}

function extrudeCircle(id: string, sketchId: string, distance: string, operation: 'newBody' | 'join' | 'cut', target?: string, flip = false): ExtrudeFeature {
  return {
    id,
    name: `Extrude ${id}`,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer: [`${sketchId}r`], holes: [] }],
    direction: { kind: 'oneSide', flip },
    extent: { kind: 'blind', distance: { expr: distance } },
    operation,
    ...(target !== undefined ? { target } : {}),
  };
}

/** The sample block: body f2 is 40 x 20 x depth (width, height and depth are parameters), with s1 as its sketch. */
function block(): ModelDocument {
  return sampleDocument({ fillet: false, chamfer: false });
}

function withFeatures(doc: ModelDocument, features: readonly Feature[]): ModelDocument {
  return features.reduce((d, f) => addFeature(d, f), doc);
}

/** The body as the interface gets it from the last valid run, and the index of the face with a given provenance key. */
function bodyOf(run: RegenResult, bodyId: string): { bodyId: string; tracked: TrackedShape } {
  const b = run.bodies.get(bodyId);
  if (!b) throw new Error(`no body ${bodyId} in the run`);
  return { bodyId, tracked: b.tracked };
}

function faceIndexOf(tracked: TrackedShape, key: string): number {
  const f = tracked.items.find((i) => i.kind === 'face' && i.key === key);
  if (!f) throw new Error(`no face ${key}`);
  return f.index;
}

function offerOn(run: RegenResult, bodyId: string, key: string): Extract<FaceSketchOffer, { ok: true }> {
  const body = bodyOf(run, bodyId);
  const offer = sketchOnFace(body, faceIndexOf(body.tracked, key));
  if (!offer.ok) throw new Error(`expected an offer: ${offer.reason}`);
  return offer;
}

function expectFrame(actual: PlaneFrame, origin: V3, xDir: V3, normal: V3): void {
  for (let i = 0; i < 3; i++) {
    expect(actual.origin[i]).toBeCloseTo(origin[i]!, 9);
    expect(actual.xDir[i]).toBeCloseTo(xDir[i]!, 9);
    expect(actual.normal[i]).toBeCloseTo(normal[i]!, 9);
  }
}

// ---------- the frame rule (pure) ----------

describe('frame rule for a face', () => {
  it('a face at an origin plane gets that plane\'s frame: top is XY, front is XZ with -Y out, right is YZ', () => {
    const top = frameOnFace([20, 10, 10], [0, 0, 1]);
    expectFrame(top, [0, 0, 10], [1, 0, 0], [0, 0, 1]);
    const front = frameOnFace([20, 0, 5], [0, -1, 0]);
    expectFrame(front, [0, 0, 0], [1, 0, 0], [0, -1, 0]);
    // The Front frame's y direction is +Z: normal x xDir = (-Y) x X = +Z.
    const y = [front.normal[1] * front.xDir[2] - front.normal[2] * front.xDir[1], front.normal[2] * front.xDir[0] - front.normal[0] * front.xDir[2], front.normal[0] * front.xDir[1] - front.normal[1] * front.xDir[0]];
    expect(y[2]).toBeCloseTo(1, 9);
    // The origin is where the model origin projects onto the plane x = 40, so it sits at (40, 0, 0).
    const right = frameOnFace([40, 10, 5], [1, 0, 0]);
    expectFrame(right, [40, 0, 0], [0, 1, 0], [1, 0, 0]);
  });

  it('on every wall, seen from outside, x runs to the right and y points up', () => {
    const walls: readonly (readonly [V3, V3])[] = [
      [[0, -1, 0], [1, 0, 0]],
      [[1, 0, 0], [0, 1, 0]],
      [[0, 1, 0], [-1, 0, 0]],
      [[-1, 0, 0], [0, -1, 0]],
    ];
    for (const [normal, right] of walls) {
      const f = frameOnFace([3, 4, 5], normal);
      expect([...f.xDir].map((v) => v + 0)).toEqual(right);
      const up = f.normal[0] * f.xDir[1] - f.normal[1] * f.xDir[0];
      expect(up).toBeCloseTo(1, 12);
    }
  });

  it('a wall that leans a little keeps y up, and the underside keeps x along +X', () => {
    for (const lean of [-0.4, 0, 0.4]) {
      const f = frameOnFace([0, 0, 0], [-Math.cos(lean), 0, Math.sin(lean)]);
      expect(f.normal[0] * f.xDir[1] - f.normal[1] * f.xDir[0]).toBeGreaterThan(0.5);
    }
    expect(frameOnFace([0, 0, 0], [0, 0, -1]).xDir).toEqual([1, 0, 0]);
  });

  it('the origin does not depend on which point of the plane is given, and xDir does not depend on the point at all', () => {
    const a = frameOnFace([0, 0, 10], [0, 0, 1]);
    const b = frameOnFace([100, 50, 10], [0, 0, 1]);
    expect(a.origin).toEqual(b.origin);
    expect(a.xDir).toEqual(b.xDir);
    const c = frameOnFace([7, 3, 25], [0, 0, 1]);
    expectFrame(c, [0, 0, 25], [1, 0, 0], [0, 0, 1]);
  });

  it('an oblique face takes the world axis with the longest projection, and the frame is right-handed', () => {
    const s = Math.SQRT1_2;
    // The projections of X and Y onto this plane are both 0.707 long, Z is 1: Z wins.
    const f = frameOnFace([0, 0, 0], [s, s, 0]);
    expectFrame(f, [0, 0, 0], [0, 0, 1], [s, s, 0]);
    const dot = f.xDir[0] * f.normal[0] + f.xDir[1] * f.normal[1] + f.xDir[2] * f.normal[2];
    expect(dot).toBeCloseTo(0, 12);
  });
});

// ---------- on the real kernel ----------

describe('a sketch on the top of a 40 x 20 x 10 block', () => {
  it('sits on the top face with the Top orientation, and a 5 mm circle extrudes into a boss of the right volume and place', async () => {
    const top = offerOn(await newRegen().regenerate(block(), { generation: 0 }).then((r) => r.current), 'f2', 'f2/cap:top');
    expectFrame(top.frame, [0, 0, 10], [1, 0, 0], [0, 0, 1]);

    const regen = newRegen();
    const doc = withFeatures(block(), [
      circleSketch('sf', top.plane, 20, 10, 5),
      extrudeCircle('fb', 'sf', '5 mm', 'join', 'f2'),
    ]);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.status).toBe('ok');
    expect(run.current.features.get('sf')).toEqual({ state: 'ok' });
    expect(run.current.features.get('fb')).toEqual({ state: 'ok' });
    expectFrame(run.current.sketches.get('sf')!.frame, [0, 0, 10], [1, 0, 0], [0, 0, 1]);

    const body = run.current.bodies.get('f2')!;
    expect(volumeOf(kernel, body.token)).toBeCloseTo(8000 + 25 * PI * 5, 2);
    expect(body.bounds.max[2]).toBeCloseTo(15, 6);
    expect(body.bounds.min[2]).toBeCloseTo(0, 6);
    // The boss sits on the top face's centre (20, 10), so the centre of mass stays on x = 20, y = 10.
    const com = kernel.session.properties(body.token).centerOfMass;
    const bossVolume = 25 * PI * 5;
    expect(com[0]).toBeCloseTo(20, 6);
    expect(com[1]).toBeCloseTo(10, 6);
    expect(com[2]).toBeCloseTo((8000 * 5 + bossVolume * 12.5) / (8000 + bossVolume), 4);
  });
});

describe('a cut from a side face', () => {
  it('a circle on the x = 40 side removes a cylinder of the right volume, from the right place', async () => {
    const base = await newRegen().regenerate(block(), { generation: 0 });
    const side = offerOn(base.current, 'f2', 'f2/lat:e2');
    // The side face x = 40 has outward normal +X: the frame is the Right frame, with the origin where the origin projects.
    expectFrame(side.frame, [40, 0, 0], [0, 1, 0], [1, 0, 0]);

    const regen = newRegen();
    // Local (10, 5) on that frame is world (40, 10, 5). Cut 5 mm into the block: flip the extrusion to the -X side.
    const doc = withFeatures(block(), [
      circleSketch('sx', side.plane, 10, 5, 3),
      extrudeCircle('fx', 'sx', '5 mm', 'cut', 'f2', true),
    ]);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get('fx')).toEqual({ state: 'ok' });
    const body = run.current.bodies.get('f2')!;
    const removed = 9 * PI * 5;
    expect(volumeOf(kernel, body.token)).toBeCloseTo(8000 - removed, 2);
    expect(body.bounds.max[0]).toBeCloseTo(40, 6);
    // The removed material is centred at x = 37.5, so the centre of mass moves towards x = 0 by the same moment.
    const com = kernel.session.properties(body.token).centerOfMass;
    expect(com[0]).toBeCloseTo((8000 * 20 - removed * 37.5) / (8000 - removed), 3);
    expect(com[1]).toBeCloseTo(10, 6);
  });
});

describe('the block changes height from 10 to 25 mm', () => {
  it('the face moves, the sketch moves with it, the boss follows, and only the features that depend on the block recompute', async () => {
    const regen = newRegen();
    const top = offerOn((await regen.regenerate(block(), { generation: 0 })).current, 'f2', 'f2/cap:top');
    const doc = withFeatures(block(), [circleSketch('sf', top.plane, 20, 10, 5), extrudeCircle('fb', 'sf', '5 mm', 'join', 'f2')]);
    await regen.regenerate(doc, { generation: 1 });

    const taller = setParamExpr(doc, 'depth', '25 mm');
    const run = await regen.regenerate(taller, { generation: 2 });
    expect(run.current.status).toBe('ok');
    expectFrame(run.current.sketches.get('sf')!.frame, [0, 0, 25], [1, 0, 0], [0, 0, 1]);
    const body = run.current.bodies.get('f2')!;
    expect(volumeOf(kernel, body.token)).toBeCloseTo(40 * 20 * 25 + 25 * PI * 5, 2);
    expect(body.bounds.max[2]).toBeCloseTo(30, 6);
    // Only what depends on the block was computed again. The other body and its sketches were reused.
    expect(run.current.stats.recomputed).toEqual(expect.arrayContaining(['f2', 'sf', 'fb']));
    expect(run.current.stats.recomputed).not.toContain('s4');
    expect(run.current.stats.recomputed).not.toContain('f5');
    expect(run.current.stats.recomputed).not.toContain('s1');
  });
});

describe('the block is resized in x and y', () => {
  it('the sketch keeps the same frame: same origin, x direction and normal', async () => {
    const regen = newRegen();
    const pick = pickTopRef((await regen.regenerate(block(), { generation: 0 })).current);
    const doc = withFeatures(block(), [circleSketch('sf', { kind: 'face', target: 'f2', face: pick }, 20, 10, 5)]);
    const before = (await regen.regenerate(doc, { generation: 1 })).current.sketches.get('sf')!.frame;
    expectFrame(before, [0, 0, 10], [1, 0, 0], [0, 0, 1]);

    const wider = setParamExpr(setParamExpr(doc, 'width', '60 mm'), 'height', '30 mm');
    const run = await regen.regenerate(wider, { generation: 2 });
    expect(run.current.status).toBe('ok');
    const after = run.current.sketches.get('sf')!.frame;
    expect(after).toEqual(before);
    expect(volumeOf(kernel, run.current.bodies.get('f2')!.token)).toBeCloseTo(60 * 30 * 10, 2);
  });
});

/** The stored reference to the top face of the block, as the interface would store it after a pick. */
function pickTopRef(run: RegenResult): TopoRef {
  const body = bodyOf(run, 'f2');
  const ref = topoRefTo(body.tracked, 'face', faceIndexOf(body.tracked, 'f2/cap:top'));
  if (!ref) throw new Error('no reference to the top face');
  return ref;
}

/** The error code an edit command throws, or undefined when it does not throw. */
function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (err) {
    return (err as { code?: string }).code;
  }
}

describe('refusals are plain errors on the sketch, and features that do not depend on it still build', () => {
  it('a curved face is refused, with a sentence, both for the query and for a stored sketch', async () => {
    const regen = newRegen();
    const cyl = withFeatures(block(), [circleSketch('sc', { kind: 'origin', plane: 'XY' }, 0, 0, 5), extrudeCircle('fc', 'sc', '10 mm', 'newBody')]);
    const run = await regen.regenerate(cyl, { generation: 0 });
    expect(run.current.features.get('fc')).toEqual({ state: 'ok' });
    const body = bodyOf(run.current, 'fc');
    const curved = body.tracked.items.find((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder')!;
    const offer = sketchOnFace(body, curved.index);
    expect(offer.ok).toBe(false);
    if (offer.ok) throw new Error('unreachable');
    expect(offer.code).toBe('FACE_NOT_FLAT');
    expect(offer.reason).toMatch(/curved/);

    const stored: PlaneRef = { kind: 'face', target: 'fc', face: topoRefTo(body.tracked, 'face', curved.index)! };
    const withCurved = withFeatures(cyl, [circleSketch('sx', stored, 0, 0, 2), extrudeCircle('fx', 'sx', '1 mm', 'join', 'fc')]);
    const bad = await regen.regenerate(withCurved, { generation: 1 });
    expect(bad.current.features.get('sx')).toMatchObject({ state: 'error', code: 'FACE_NOT_FLAT' });
    expect(bad.current.features.get('sx')).toMatchObject({ message: expect.stringMatching(/curved face/) });
    expect(bad.current.sketches.has('sx')).toBe(false);
    expect(bad.current.features.get('fx')).toEqual({ state: 'blocked', because: ['f:sx'] });
  });

  it('a base edit that removes the side face gives a plain error on the sketch, other bodies still build, and undo restores everything', async () => {
    // The base profile becomes a circle, so the rectangle's side faces (f2/lat:e1 .. e4) no longer exist.
    // The top face (f2/cap:top) is still there. Only the side-face sketch and its cut are affected.
    const start = await newRegenRun(block());
    const side = offerOn(start, 'f2', 'f2/lat:e2');
    const doc0 = withFeatures(block(), [
      circleSketch('sx', side.plane, 10, 5, 3),
      extrudeCircle('fx', 'sx', '5 mm', 'cut', 'f2', true),
    ]);
    const withCircleSketch = addFeature(doc0, circleSketch('sc', { kind: 'origin', plane: 'XY' }, 20, 10, 5), 1);
    const store = newStore(withCircleSketch);
    const first = await store.rebuild();
    expect(first.current.features.get('fx')).toEqual({ state: 'ok' });
    const volumeBefore = volumeOf(kernel, first.current.bodies.get('f2')!.token);
    const docBefore = store.document;

    const edited = await store.apply('Base profile is a circle', 'user', (d) =>
      editFeature(d, 'f2', (f) => ({ ...f, profiles: [{ sketchId: 'sc', outer: ['scr'], holes: [] }] }) as Feature),
    );
    expect(edited!.current.features.get('sx')).toMatchObject({ state: 'error', code: 'FACE_LOST' });
    expect(edited!.current.features.get('sx')).toMatchObject({ message: expect.stringMatching(/no longer exists/) });
    expect(edited!.current.features.get('fx')).toEqual({ state: 'blocked', because: ['f:sx'] });
    expect(edited!.current.features.get('s4')).toEqual({ state: 'ok' });
    expect(edited!.current.features.get('f5')).toEqual({ state: 'ok' });
    expect(edited!.current.bodies.has('f5')).toBe(true);
    expect(edited!.current.sketches.has('sx')).toBe(false);

    const undone = await store.undo();
    expect(store.document).toEqual(docBefore);
    expect(undone!.current.status).toBe('ok');
    expect(undone!.current.features.get('sx')).toEqual({ state: 'ok' });
    expect(undone!.current.features.get('fx')).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, undone!.current.bodies.get('f2')!.token)).toBeCloseTo(volumeBefore, 4);
  });

  it('a base edit that flips the block to the other side moves the top face down, and the sketch and boss follow it', async () => {
    const regen = newRegen();
    const top = offerOn((await regen.regenerate(block(), { generation: 0 })).current, 'f2', 'f2/cap:top');
    const doc = withFeatures(block(), [circleSketch('sf', top.plane, 20, 10, 5), extrudeCircle('fb', 'sf', '5 mm', 'join', 'f2')]);
    const flipped = editFeature(doc, 'f2', (f) => ({ ...f, direction: { kind: 'oneSide', flip: true } }) as Feature);
    const run = await regen.regenerate(flipped, { generation: 1 });
    // The block now spans z = -10 .. 0. Its top face is still +Z, so the sketch moves with it and keeps its frame.
    expect(run.current.features.get('sf')).toEqual({ state: 'ok' });
    expectFrame(run.current.sketches.get('sf')!.frame, [0, 0, 0], [1, 0, 0], [0, 0, 1]);
    expect(run.current.bodies.get('f2')!.bounds.max[2]).toBeCloseTo(5, 6);
    expect(run.current.bodies.get('f2')!.bounds.min[2]).toBeCloseTo(-10, 6);
  });

  it('a stored face whose outward normal no longer matches is refused as changed, and no sketch is made on it', async () => {
    const regen = newRegen();
    const run = (await regen.regenerate(block(), { generation: 0 })).current;
    const ref = pickTopRef(run);
    // The reference as stored says the face faced -Z when it was picked. The key now names a +Z face, so it must not be used.
    const turned: TopoRef = { ...ref, fingerprint: { ...ref.fingerprint, axis: [0, 0, -1] } };
    const doc = withFeatures(block(), [circleSketch('sf', { kind: 'face', target: 'f2', face: turned }, 20, 10, 5)]);
    const bad = await regen.regenerate(doc, { generation: 1 });
    expect(bad.current.features.get('sf')).toMatchObject({ state: 'error', code: 'FACE_CHANGED' });
    expect(bad.current.sketches.has('sf')).toBe(false);
  });
});

/** A regeneration of a document, returning its current result. */
async function newRegenRun(doc: ModelDocument): Promise<RegenResult> {
  return (await newRegen().regenerate(doc, { generation: 0 })).current;
}

// ---------- the reference rule, on synthetic tracked shapes (pure) ----------

describe('resolving a stored face never chooses between candidates', () => {
  const fp: Fingerprint = { type: 'face', geom: 'plane', area: 800, centroid: [20, 10, 10], axis: [0, 0, 1] };
  const face = (index: number, key: string, extra: Partial<Fingerprint> = {}) => ({
    kind: 'face' as const,
    index,
    key,
    createdBy: 'f2',
    fingerprint: { ...fp, ...extra },
  });
  const ref = { featureId: 'f2', type: 'face' as const, key: 'f2/cap:top', fingerprint: fp, cardinality: 'one' as const };

  it('an exact key match is the face', () => {
    const r = resolveFaceForSketch(ref, { items: [face(0, 'f2/cap:bottom'), face(1, 'f2/cap:top')], aliases: new Map() });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.face.index).toBe(1);
  });

  it('a key that names two faces is ambiguous, never one of them', () => {
    const r = resolveFaceForSketch(ref, { items: [face(0, 'f2/cap:top'), face(1, 'f2/cap:top')], aliases: new Map() });
    expect(r).toMatchObject({ ok: false, code: 'FACE_AMBIGUOUS' });
  });

  it('a split face (its pieces are named K~0 and K~1) is ambiguous, even when only one piece is left', () => {
    const r = resolveFaceForSketch(ref, { items: [face(0, 'f2/cap:top~0')], aliases: new Map() });
    expect(r).toMatchObject({ ok: false, code: 'FACE_AMBIGUOUS' });
  });

  it('a split whose pieces all lie in the key piece\'s plane keeps the sketch on the piece with the key (it does not move)', () => {
    // A slot cut through the top: the piece with the key and its sibling are both in z = 10, side by side.
    const keyPiece = face(0, 'f2/cap:top', { centroid: [10, 10, 10] });
    const sibling = face(1, 'f2/cap:top~1', { centroid: [30, 10, 10] });
    const r = resolveFaceForSketch(ref, { items: [keyPiece, sibling], aliases: new Map() });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.face.index).toBe(0);
      expect(r.frame.origin[2]).toBeCloseTo(10, 9);
    }
  });

  it('a split with a piece that has left the key piece\'s plane is ambiguous, never the key piece', () => {
    const keyPiece = face(0, 'f2/cap:top', { centroid: [10, 10, 10] });
    const stepped = face(1, 'f2/cap:top~1', { centroid: [30, 10, 4] });
    const r = resolveFaceForSketch(ref, { items: [keyPiece, stepped], aliases: new Map() });
    expect(r).toMatchObject({ ok: false, code: 'FACE_AMBIGUOUS' });
  });

  it('a split with a sibling whose normal has turned is ambiguous, even if its centroid is in the plane', () => {
    const keyPiece = face(0, 'f2/cap:top', { centroid: [10, 10, 10] });
    const tilted = face(1, 'f2/cap:top~1', { centroid: [30, 10, 10], axis: [1, 0, 0] });
    const r = resolveFaceForSketch(ref, { items: [keyPiece, tilted], aliases: new Map() });
    expect(r).toMatchObject({ ok: false, code: 'FACE_AMBIGUOUS' });
  });

  it('a missing key is lost, even when another face has exactly the same fingerprint', () => {
    const r = resolveFaceForSketch(ref, { items: [face(0, 'f9/cap:top')], aliases: new Map() });
    expect(r).toMatchObject({ ok: false, code: 'FACE_LOST' });
  });

  it('an alias from a merge resolves to the merged face', () => {
    const r = resolveFaceForSketch(ref, { items: [face(3, 'f5/cap:top')], aliases: new Map([['f2/cap:top', 3]]) });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.face.index).toBe(3);
  });

  it('a flat face whose outward normal has turned is refused as changed', () => {
    const r = resolveFaceForSketch(ref, { items: [face(0, 'f2/cap:top', { axis: [0, 0, -1] })], aliases: new Map() });
    expect(r).toMatchObject({ ok: false, code: 'FACE_CHANGED' });
  });

  it('a face with no direction is refused, not given a made-up frame', () => {
    const r = resolveFaceForSketch(ref, { items: [face(0, 'f2/cap:top', { axis: [0, 0, 0] })], aliases: new Map() });
    expect(r).toMatchObject({ ok: false, code: 'FACE_NOT_FLAT' });
  });

  it('a curved face is refused as not flat', () => {
    const r = resolveFaceForSketch(ref, { items: [face(0, 'f2/cap:top', { geom: 'cylinder' })], aliases: new Map() });
    expect(r).toMatchObject({ ok: false, code: 'FACE_NOT_FLAT' });
  });
});

// ---------- the query for the interface ----------

describe('the query: can a sketch go on a picked face', () => {
  it('a flat face gives a stable reference and the frame; the reference names the body and the key, never an index', async () => {
    const run = await newRegenRun(block());
    const offer = offerOn(run, 'f2', 'f2/cap:top');
    expect(offer.plane.kind).toBe('face');
    expect(offer.plane.target).toBe('f2');
    expect(offer.plane.face.key).toBe('f2/cap:top');
    expect(offer.plane.face.featureId).toBe('f2');
    expect(Object.keys(offer.plane)).toEqual(['kind', 'target', 'face', 'xAxis']);
    expect(Object.keys(offer.plane.face)).not.toContain('index');
    expect(offer.faceKey).toBe('f2/cap:top');
    // The offer's reference resolves to the same face on the body it was made from.
    const again = resolveFaceForSketch(offer.plane.face, bodyOf(run, 'f2').tracked);
    expect(again.ok).toBe(true);
  });

  it('refusals come with a reason in words', async () => {
    const cyl = await newRegenRun(withFeatures(block(), [circleSketch('sc', { kind: 'origin', plane: 'XY' }, 0, 0, 5), extrudeCircle('fc', 'sc', '10 mm', 'newBody')]));
    const body = bodyOf(cyl, 'fc');
    const curved = body.tracked.items.find((i) => i.kind === 'face' && i.fingerprint.geom === 'cylinder')!;
    const notCurved = sketchOnFace(body, curved.index);
    expect(notCurved).toMatchObject({ ok: false, code: 'FACE_NOT_FLAT' });
    const missing = sketchOnFace(body, 999);
    expect(missing).toMatchObject({ ok: false, code: 'NOT_IN_BODY' });
    if (!missing.ok) expect(missing.reason.length).toBeGreaterThan(10);
  });
});

// ---------- the graph, the tree order and rollback ----------

describe('the dependency graph, rollback and reordering respect a sketch on a face', () => {
  it('the sketch depends on the body it sits on and on the feature that made the face', async () => {
    const run = await newRegenRun(block());
    const top = offerOn(run, 'f2', 'f2/cap:top');
    const doc = withFeatures(block(), [circleSketch('sf', top.plane, 20, 10, 5), extrudeCircle('fb', 'sf', '5 mm', 'join', 'f2')]);
    const g = buildGraph(doc);
    expect(g.deps.get('f:sf')!.has('f:f2')).toBe(true);
    expect(g.issues).toEqual([]);
    expect(directDependents(doc, 'f2')).toEqual(expect.arrayContaining(['sf', 'fb']));
  });

  it('a sketch cannot be added or moved in front of the face it lies on', async () => {
    const top = offerOn(await newRegenRun(block()), 'f2', 'f2/cap:top');
    const doc = block();
    const sketch = circleSketch('sf', top.plane, 20, 10, 5);
    expect(codeOf(() => addFeature(doc, sketch, 1))).toBe('BEFORE_DEPENDENCY');
    const after = addFeature(doc, sketch);
    expect(codeOf(() => moveFeature(after, 'sf', 0))).toBeDefined();
    expect(codeOf(() => moveFeature(after, 'sf', 0))).toMatch(/BEFORE_DEPENDENCY|CHANGES_BODY_INPUT/);
  });

  it('rolling back to before the block rolls back the sketch and its boss, with no error', async () => {
    const top = offerOn(await newRegenRun(block()), 'f2', 'f2/cap:top');
    const doc = withFeatures(block(), [circleSketch('sf', top.plane, 20, 10, 5), extrudeCircle('fb', 'sf', '5 mm', 'join', 'f2')]);
    const run = await newRegen().regenerate(setRollback(doc, 's1'), { generation: 1 });
    expect(run.current.features.get('f2')).toEqual({ state: 'rolledBack' });
    expect(run.current.features.get('sf')).toEqual({ state: 'rolledBack' });
    expect(run.current.features.get('fb')).toEqual({ state: 'rolledBack' });
    expect(run.current.status).toBe('ok');
  });
});

// ---------- save, load and undo ----------

describe('save, load and undo round-trip a sketch on a face', () => {
  it('the saved file holds the body and the key, and loads back to the same document with the same result', async () => {
    const top = offerOn(await newRegenRun(block()), 'f2', 'f2/cap:top');
    const unsolved = withFeatures(block(), [circleSketch('sf', top.plane, 20, 10, 5), extrudeCircle('fb', 'sf', '5 mm', 'join', 'f2')]);
    // A saved file holds the solved positions: the fixture's stored rectangle is brought to its sizes first, by a load.
    const settling = newStore(block());
    await settling.load(serializeProject(unsolved, '2026-12-16T00:00:00Z'));
    const doc = settling.document;
    const text = serializeProject(doc, '2026-12-16T00:00:00Z');
    expect(modelMeaning(parseProject(text).document)).toEqual(modelMeaning(doc));
    expect(text).not.toMatch(/"token"|"triangle|"tokens"/);

    const store = newStore(block());
    const loaded = await store.load(text);
    expect(modelMeaning(store.document)).toEqual(modelMeaning(doc));
    expect(volumeOf(kernel, loaded.current.bodies.get('f2')!.token)).toBeCloseTo(8000 + 25 * PI * 5, 2);
    expect(loaded.current.sketches.get('sf')!.frame.origin[2]).toBeCloseTo(10, 9);
  });

  it('adding the sketch and undoing it restores the exact document', async () => {
    const top = offerOn(await newRegenRun(block()), 'f2', 'f2/cap:top');
    const store = newStore(block());
    await store.rebuild();
    const before = store.document;
    await store.apply('Sketch on top', 'user', (d) => addFeature(d, circleSketch('sf', top.plane, 20, 10, 5)));
    expect(store.document.features.some((f) => f.id === 'sf')).toBe(true);
    await store.undo();
    expect(store.document).toEqual(before);
  });

  it('a file saved before this change still opens and regenerates', async () => {
    const text = readFileSync(new URL('./fixtures/v1-sample.json', import.meta.url), 'utf8');
    const doc = parseProject(text).document;
    expect(migrateDocument(doc).features.length).toBe(doc.features.length);
    const run = await newRegen().regenerate(doc, { generation: 1 });
    expect(run.current.status).toBe('ok');
  });
});

// ---------- the x axis is chosen once, when the sketch is placed, and kept (P3-07a part 1) ----------

describe('the x axis is chosen when the sketch is placed and stored, so a turning face does not spin the sketch', () => {
  /** A one-face body whose only face has this outward normal. */
  function oneFace(normal: V3, key = 'K'): TrackedShape {
    return {
      items: [
        {
          kind: 'face',
          index: 0,
          key,
          createdBy: 'b',
          fingerprint: { type: 'face', geom: 'plane', area: 100, centroid: [0, 0, 0], axis: [...normal] as [number, number, number] },
        },
      ],
      aliases: new Map(),
    };
  }
  // A face whose normal has no X component: n = (0.6, 0.8 cos p, 0.8 sin p). Its projections of Y and Z cross at p = 45 degrees.
  const placedNormal: V3 = [0.6, 0.8 * Math.cos(Math.PI / 6), 0.8 * Math.sin(Math.PI / 6)];
  const turnedNormal: V3 = [0.6, 0.8 * Math.cos(Math.PI / 3), 0.8 * Math.sin(Math.PI / 3)];

  it('the placed face gets the axis with the longest projection, and that choice is stored in the plane', () => {
    expect(chooseXAxis(placedNormal)).toBe('Z');
    const offer = sketchOnFace({ bodyId: 'b', tracked: oneFace(placedNormal) }, 0);
    expect(offer.ok).toBe(true);
    if (!offer.ok) throw new Error('unreachable');
    expect(offer.plane.xAxis).toBe('Z');
    expect(Object.keys(offer.plane)).toEqual(['kind', 'target', 'face', 'xAxis']);
  });

  it('after the face turns past the default crossover, the sketch keeps the stored axis: the x direction does not change', () => {
    const offer = sketchOnFace({ bodyId: 'b', tracked: oneFace(placedNormal) }, 0);
    if (!offer.ok) throw new Error(offer.reason);
    // Without a stored axis the rule would now pick Y: the sketch would turn by 90 degrees.
    expect(chooseXAxis(turnedNormal)).toBe('Y');

    const later = resolveFaceForSketch(offer.plane.face, oneFace(turnedNormal), offer.plane.xAxis);
    expect(later.ok).toBe(true);
    if (!later.ok) throw new Error('unreachable');
    // The x direction is the Z axis projected onto the turned face, not the Y axis.
    const [nx, ny, nz] = turnedNormal as [number, number, number];
    const zProj = [-nz * nx, -nz * ny, 1 - nz * nz];
    const len = Math.hypot(zProj[0]!, zProj[1]!, zProj[2]!);
    for (let i = 0; i < 3; i++) expect(later.frame.xDir[i]).toBeCloseTo(zProj[i]! / len, 9);
    expect(later.xAxis).toBe('Z');
  });

  it('a stored axis whose projection has become too short is refused with a sentence, not used', () => {
    // The stored direction is +Z. This face turned until it is nearly parallel to Z: the Z projection is only 0.4 long.
    const steep: V3 = [0.4, 0, Math.sqrt(1 - 0.16)];
    const stored = { kind: 'face' as const, target: 'b', face: { featureId: 'b', type: 'face' as const, key: 'K', fingerprint: { type: 'face' as const, geom: 'plane', centroid: [0, 0, 0] as V3, axis: [0, 0, 1] as V3 }, cardinality: 'one' as const } };
    const r = resolveFaceForSketch(stored.face, oneFace(steep), 'Z');
    expect(r).toMatchObject({ ok: false, code: 'FACE_AXIS_TOO_SHORT' });
    if (!r.ok) expect(r.message).toMatch(/no longer reliable/);
  });

  it('a face turned more than 60 degrees from where it was picked is refused as changed', () => {
    const top: V3 = [0, 0, 1];
    const sideways: V3 = [1, 0, 0];
    const stored = { featureId: 'b', type: 'face' as const, key: 'K', fingerprint: { type: 'face' as const, geom: 'plane', centroid: [0, 0, 0] as V3, axis: top }, cardinality: 'one' as const };
    expect(resolveFaceForSketch(stored, oneFace(sideways), 'X')).toMatchObject({ ok: false, code: 'FACE_CHANGED' });
    // A 23 degree turn is the same face.
    expect(resolveFaceForSketch(stored, oneFace(turnedNormal), 'Z').ok).toBe(true);
  });

  it('a sketch on a real top face stores X, and its boss is still placed and sized as before', async () => {
    const top = offerOn((await newRegen().regenerate(block(), { generation: 0 })).current, 'f2', 'f2/cap:top');
    expect(top.plane.xAxis).toBe('X');
    const regen = newRegen();
    const doc = withFeatures(block(), [circleSketch('sf', top.plane, 20, 10, 5), extrudeCircle('fb', 'sf', '5 mm', 'join', 'f2')]);
    const run = await regen.regenerate(doc, { generation: 1 });
    expect(run.current.features.get('fb')).toEqual({ state: 'ok' });
    expect(volumeOf(kernel, run.current.bodies.get('f2')!.token)).toBeCloseTo(8000 + 25 * PI * 5, 2);
  });

  it('a stored axis is what the rebuild uses: a sketch stored with Y gets the Y direction on the real top face', async () => {
    const top = offerOn((await newRegen().regenerate(block(), { generation: 0 })).current, 'f2', 'f2/cap:top');
    const yFirst: FacePlaneRef = { ...top.plane, xAxis: 'Y' };
    const run = await newRegen().regenerate(withFeatures(block(), [circleSketch('sy', yFirst, 20, 10, 5)]), { generation: 1 });
    expect(run.current.features.get('sy')).toEqual({ state: 'ok' });
    expectFrame(run.current.sketches.get('sy')!.frame, [0, 0, 10], [0, 1, 0], [0, 0, 1]);
  });
});

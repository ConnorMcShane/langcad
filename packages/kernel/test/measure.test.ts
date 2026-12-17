/**
 * Exact measurement on the real kernel: the sub-shape geometry that the Measure tool reads. Every expected value is written
 * out in closed form. Block 60 x 40 x 10 (x -30..30, y -20..20, z 0..10) with one hole of diameter 12 at (15, 0).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import { close, rectProfile } from './helpers.js';
import type { ShapeToken } from '../src/contract.js';

let s: KernelSession;
let token: ShapeToken;
let faces: ReturnType<KernelSession['describe']>['faces'];
let edges: ReturnType<KernelSession['describe']>['edges'];

beforeAll(async () => {
  s = await KernelSession.create();
  const profile = { ...rectProfile(-30, -20, 60, 40), holes: [{ kind: 'circle' as const, center: [15, 0] as const, radius: 6 }] };
  const f = await s.run({ op: 'profileFace', profile }, []);
  token = (await s.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 10 } }, [f.shape])).shape;
  const d = s.describe(token);
  faces = d.faces;
  edges = d.edges;
});
afterAll(() => s.disposeSync());

describe('measure: exact sub-shape geometry', () => {
  it('the top face is 2400 - 36 pi mm2, a plane with normal +z at z 10', () => {
    const top = faces.find((f) => f.fingerprint.geom === 'plane' && Math.abs(f.fingerprint.centroid[2] - 10) < 1e-6 && Math.abs((f.fingerprint.area ?? Number.NaN) - (2400 - 36 * Math.PI)) < 1e-3);
    expect(top).toBeDefined();
    const m = s.measure(token, 'face', top!.index);
    expect(m.kind).toBe('face');
    if (m.kind !== 'face') throw new Error('not a face');
    close(m.area, 2400 - 36 * Math.PI, 1e-9);
    expect(m.surface.kind).toBe('plane');
    close(m.normal[2], 1, 1e-9);
  });

  it('the hole wall is a cylinder of radius 6 with area 120 pi mm2, and its axis is at (15, 0)', () => {
    const wall = faces.find((f) => f.fingerprint.geom === 'cylinder')!;
    const m = s.measure(token, 'face', wall.index);
    if (m.kind !== 'face') throw new Error('not a face');
    close(m.area, 120 * Math.PI, 1e-9);
    expect(m.surface.kind).toBe('cylinder');
    close(m.surface.radius ?? Number.NaN, 6, 1e-9);
    const axis = m.surface.location!;
    close(axis[0], 15, 1e-9);
    close(axis[1], 0, 1e-9);
  });

  it('the hole circle is a circle of radius 6 and length 12 pi mm', () => {
    const circle = edges.find((e) => e.fingerprint.geom === 'circle')!;
    const m = s.measure(token, 'edge', circle.index);
    if (m.kind !== 'edge') throw new Error('not an edge');
    close(m.length, 12 * Math.PI, 1e-9);
    expect(m.curve.kind).toBe('circle');
    close(m.curve.radius ?? Number.NaN, 6, 1e-9);
  });

  it('a straight top edge is 60 mm long and a line', () => {
    const e = edges.find((x) => x.fingerprint.geom === 'line' && Math.abs((x.fingerprint.length ?? 0) - 60) < 1e-6)!;
    const m = s.measure(token, 'edge', e.index);
    if (m.kind !== 'edge') throw new Error('not an edge');
    close(m.length, 60, 1e-9);
    expect(m.curve.kind).toBe('line');
  });

  it('a corner vertex is at (30, 20, 10), one of the eight block corners', () => {
    const points: number[][] = [];
    for (let i = 0; i < 40; i++) {
      try {
        const m = s.measure(token, 'vertex', i);
        if (m.kind === 'vertex') points.push([...m.point]);
      } catch {
        break;
      }
    }
    expect(points.some((p) => Math.abs(p[0]! - 30) < 1e-9 && Math.abs(p[1]! - 20) < 1e-9 && Math.abs(p[2]! - 10) < 1e-9)).toBe(true);
  });

  it('an index that is not in the body is refused in plain words', () => {
    expect(() => s.measure(token, 'face', 9999)).toThrow(KernelError);
  });
});

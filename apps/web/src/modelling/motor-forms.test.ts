import { describe, expect, it } from 'vitest';
import type { ExtrudeFeature, SketchFeature, TopoRef } from '@cad/document';
import { motorNote, motorOpenings, motorSpot, wallOf, wallThickness, type MotorChoice, type Triangles, type Wall } from './motor-forms';

/** A block from (0, 0, 0) to the given corner, as twelve triangles. */
function block([x, y, z]: readonly [number, number, number]): Triangles {
  const positions = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0]));
  const quads = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
  return { positions, indices: new Uint32Array(quads.flatMap(([a, b, c, d]) => [a!, b!, c!, a!, c!, d!])) };
}
const ref = (axis: readonly [number, number, number], geom = 'plane'): TopoRef => ({ featureId: 'p', type: 'face', key: 'k', cardinality: 'one', fingerprint: { type: 'face', geom, centroid: [0, 0, 0], axis } });
const top = wallOf('p', ref([0, 0, 1]), [[0, 0, 6], [90, 70, 6]]) as Wall;
const front = wallOf('p', ref([0, -1, 0]), [[0, 0, 0], [90, 0, 60]]) as Wall;
const motor = (size: string, over: Partial<MotorChoice> = {}): MotorChoice => ({ size, shift: [0, 0], turn: 0, ...over });

describe('a motor on a wall', () => {
  it('takes flat faces along X, Y or Z only', () => {
    expect(top).toMatchObject({ middle: [45, 35, 6], normal: [0, 0, 1] });
    expect(wallOf('p', ref([0, 0, 1], 'cylinder'), [[0, 0, 0]])).toBeNull();
    expect(wallOf('p', ref([0, 0.6, 0.8]), [[0, 0, 0]])).toBeNull();
    expect(wallOf('p', undefined, [])).toBeNull();
  });
  it('points the shaft of a stepper through the wall, and that of a servo out of it', () => {
    expect(motorSpot(motor('NEMA17', { shift: [5, -2] }), top)).toMatchObject({ place: [50, 33, 6], facing: '-Z' });
    expect(motorSpot(motor('SG90'), top).facing).toBe('Z');
    expect(motorSpot(motor('NEMA17', { shift: [0, 4] }), front)).toMatchObject({ place: [45, 0, 34], facing: 'Y' });
  });
  it('measures the wall, and says when the motor lies beside it', () => {
    expect(wallThickness(motor('NEMA17'), top, block([90, 70, 6]))).toBe(6);
    expect(wallThickness(motor('NEMA17'), front, block([90, 8, 60]))).toBe(8);
    expect(wallThickness(motor('NEMA17', { shift: [200, 0] }), top, block([90, 70, 6]))).toBeUndefined();
    expect(motorNote(motor('NEMA17'), 6)).toContain('18 mm out on the other side');
    expect(motorNote(motor('28BYJ-48'), 12)).toContain('does not come out');
    expect(motorNote(motor('NEMA17'), undefined)).toContain('beside');
  });
  it('opens the wall for the shaft and the screws, turned with the motor', () => {
    const [marks, cut] = motorOpenings(motor('28BYJ-48', { turn: Math.PI / 2 }), top, '6 mm', { id: 'm', name: 'Motor 1' }) as [SketchFeature, ExtrudeFeature];
    const at = (id: string) => { const p = marks.entities.find((e) => e.id === id); return p?.kind === 'point' ? [p.x, p.y] : undefined; };
    // The foot of the origin on the face is the zero of its sketch.
    expect(at('pilot_c')).toEqual([45, 35]);
    expect([at('screw_1_c'), at('screw_2_c')]).toEqual([[53, 17.5], [53, 52.5]]);
    expect(cut).toMatchObject({ operation: 'cut', target: 'p', direction: { kind: 'oneSide', flip: true } });
    expect(cut.profiles).toHaveLength(3);
  });
});

describe('a part from the library on a wall', () => {
  const part = (size: string, over: Partial<MotorChoice> = {}): MotorChoice => motor(size, { part: 'part', ...over });
  it('sits behind a panel whose front was clicked, and looks out of it', () => {
    expect(motorSpot(part('fader-60mm', { front: true }), top, 3)).toMatchObject({ place: [45, 35, 3], facing: 'Z' });
    expect(motorSpot(part('fader-60mm'), top, 3)).toMatchObject({ place: [45, 35, 6], facing: '-Z' });
    expect(motorSpot(part('key-switch-mx', { front: true }), top, 3)).toMatchObject({ place: [45, 35, 6], facing: 'Z' });
  });
  it('opens the panel for its lever and its screws', () => {
    const [marks, cut] = motorOpenings(part('fader-15mm', { front: true }), top, '3 mm', { id: 'f', name: 'Fader' }) as [SketchFeature, ExtrudeFeature];
    expect(cut).toMatchObject({ operation: 'cut', direction: { flip: true } });
    expect(cut.profiles).toHaveLength(3);
    expect(marks.entities.filter((e) => e.kind === 'circle').map((e) => (e.kind === 'circle' ? e.radius * 2 : 0))).toEqual([2.4, 2.4]);
  });
  it('gives a board posts with a hole for each screw', () => {
    const board = part('raspberry-pi-5', { posts: 5 });
    expect(motorSpot(board, top)).toMatchObject({ place: [45, 35, 11], facing: 'Z' });
    const [, posts] = motorOpenings(board, top, '5 mm', { id: 'b', name: 'Pi' }) as [SketchFeature, ExtrudeFeature];
    expect(posts).toMatchObject({ id: 'b_posts', operation: 'join', direction: { flip: false } });
    expect(posts.profiles.map((p) => p.holes.length)).toEqual([1, 1, 1, 1]);
  });
  it('says when the panel is too thick', () => {
    expect(motorNote(part('potentiometer-16mm'), 6)).toContain('4 mm at most');
    expect(motorNote(part('potentiometer-16mm'), 3)).toBe('The wall is 3 mm thick.');
  });
});

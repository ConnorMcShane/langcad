// An edge that something interrupts is several edges between the same two faces, so they have one name.
import { describe, expect, it } from 'vitest';
import { indexOfShownKey, resolveRef, shownKeyOf, topoRefTo, type TrackedShape } from '../src/index';

const edge = (index: number, key: string, x: number) => ({ kind: 'edge' as const, index, key, createdBy: 'block', fingerprint: { type: 'edge' as const, geom: 'line', length: 25, centroid: [x, -10, 10] as const } });
const RIM = 'block/cap:top&block/lat:front';
const shape = { items: [edge(0, RIM, -17.50004), edge(1, 'block/cap:top&block/lat:left', 0), edge(2, RIM, 17.5)], aliases: new Map() } as unknown as TrackedShape;

describe('edges with the same name', () => {
  it('are numbered in the view, and found again by that', () => {
    expect([0, 1, 2].map((i) => shownKeyOf(shape, 'edge', i))).toEqual([RIM, 'block/cap:top&block/lat:left', `${RIM}#2`]);
    for (const i of [0, 1, 2]) expect(indexOfShownKey(shape, 'edge', shownKeyOf(shape, 'edge', i)!)).toBe(i);
    expect(indexOfShownKey(shape, 'edge', `${RIM}#3`)).toBeUndefined();
    expect(indexOfShownKey(shape, 'edge', 'other')).toBeUndefined();
  });
  it('are told apart by their place, each leading to itself', () => {
    for (const i of [0, 2]) expect(resolveRef(topoRefTo(shape, 'edge', i)!, shape)).toMatchObject({ state: 'resolved', targets: [i] });
    expect(topoRefTo(shape, 'edge', 0)!.query).toEqual({ kind: 'select', between: ['block/cap:top', 'block/lat:front'], near: [-17.5, -10, 10] });
  });
  it('and an edge with a name of its own goes by that name', () => {
    expect(topoRefTo(shape, 'edge', 1)!.query).toBeUndefined();
  });
  it('two faces of one name, as on two pegs of one step, are told apart the same way', () => {
    const face = (index: number, key: string, x: number) => ({ kind: 'face' as const, index, key, createdBy: 'pegs', fingerprint: { type: 'face' as const, geom: 'plane', area: 200, centroid: [x, 0, 12] as const } });
    const pegs = { items: [face(0, 'pegs/cap:top', -20), face(1, 'pegs/cap:top', 20), face(2, 'pegs/lat:a', 0)], aliases: new Map() } as unknown as TrackedShape;
    for (const i of [0, 1]) expect(resolveRef(topoRefTo(pegs, 'face', i)!, pegs)).toMatchObject({ state: 'resolved', targets: [i] });
    expect(topoRefTo(pegs, 'face', 1)!.query).toEqual({ kind: 'select', on: ['pegs/cap:top'], near: [20, 0, 12] });
    expect(topoRefTo(pegs, 'face', 2)!.query).toBeUndefined();
  });
});

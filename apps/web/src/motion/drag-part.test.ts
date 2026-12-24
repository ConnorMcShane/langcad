import { beforeEach, describe, expect, it } from 'vitest';
import type { Mechanism } from '@cad/engine/moving';
import { driveOf, gripPart, settingFor } from './drag-part';
import { motionStore, setDrive, setMechanism } from './motion-store';

const Z = { point: [0, 0, 0] as const, dir: [0, 0, 1] as const };
const X = { point: [0, 0, 0] as const, dir: [1, 0, 0] as const };
const make = (): Mechanism => ({
  joints: [
    { id: 'turn', kind: 'hinge', body: 'arm', on: 'base', line: Z },
    { id: 'fix', kind: 'fixed', body: 'knob', on: 'arm' },
    { id: 'out', kind: 'slider', body: 'drawer', on: 'base', line: X },
    { id: 'crank_turn', kind: 'hinge', body: 'crank', line: Z },
    { id: 'drive', kind: 'gears', body: 'wheel', by: 'crank', ratio: 0.5, line: Z, byLine: Z },
  ],
  drives: [
    { id: 'turn', body: 'arm', unit: 'angle', from: 0, to: Math.PI },
    { id: 'out', body: 'drawer', unit: 'length', from: 0, to: 60 },
    { id: 'crank_turn', body: 'crank', unit: 'angle', from: 0, to: 2 * Math.PI },
  ],
  lost: [],
});
/** Seen from above, one pixel for a mm. */
const above = (p: readonly [number, number, number]) => ({ x: p[0], y: -p[1] });

describe('dragging a part', () => {
  beforeEach(() => setMechanism(make()));

  it('finds the joint that moves a part, also through what carries it', () => {
    const m = make();
    expect(['arm', 'knob', 'drawer', 'wheel', 'base'].map((b) => driveOf(m, b)?.id)).toEqual(['turn', 'turn', 'out', 'crank_turn', undefined]);
    expect(gripPart('base', [0, 0, 0], above)).toBeNull();
  });

  it('a drawer follows the pointer and stops at its end', () => {
    const follow = gripPart('drawer', [5, 0, 0], above)!;
    follow(30, 12);
    expect(motionStore.getState().values.out).toBeCloseTo(25, 1);
    follow(500, 0);
    expect(motionStore.getState().values.out).toBe(60);
    follow(-500, 0);
    expect(motionStore.getState().values.out).toBe(0);
  });

  it('an arm and what is fixed to it turn to the pointer', () => {
    const follow = gripPart('knob', [10, 0, 0], above)!;
    follow(0, -10);
    expect(motionStore.getState().values.turn).toBeCloseTo(Math.PI / 2, 2);
    follow(-10, 0);
    expect(motionStore.getState().values.turn).toBeCloseTo(Math.PI, 2);
  });

  it('a crank goes round past its end, and a part seen end on stays', () => {
    setDrive('crank_turn', 2 * Math.PI - 0.1);
    gripPart('crank', [10, 0, 0], above)!(10, -1);
    expect(motionStore.getState().values.crank_turn).toBeCloseTo(0.1, 2);
    const s = motionStore.getState();
    expect(settingFor(s, s.mechanism.drives[1]!, 'drawer', [0, 0, 0], { x: 50, y: 50 }, (p) => ({ x: p[1], y: p[2] }))).toBe(0);
  });
});

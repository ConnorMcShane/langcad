import { beforeEach, describe, expect, it } from 'vitest';
import { mechanismOf, type Mechanism } from '@cad/engine/moving';
import { driveOf, gripPart, settingFor } from './drag-part';
import { forgetByHand, motionStore, placeByHand, posesNow, setApart, setContacts, setDrive, setMechanism } from './motion-store';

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
  beforeEach(() => {
    setMechanism(make());
    setApart(0);
  });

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

describe('dragging a part that a rod moves', () => {
  /** A crank of 10 mm, a rod of 40 mm and a slide at 50, all drawn in one line: there the slide does not move with a small turn. */
  const looped = (): Mechanism => mechanismOf(
    [
      { id: 'turn', kind: 'hinge', body: 'crank', on: 'base', axis: about(0), from: 0, to: 2 * Math.PI, span },
      { id: 'low', kind: 'hinge', body: 'rod', on: 'crank', axis: about(10), from: 0, to: 2 * Math.PI, span },
      { id: 'run', kind: 'slider', body: 'block', on: 'base', axis: { kind: 'ref', ref: { kind: 'originAxis', axis: 'X' } }, from: -20, to: 0, span },
      { id: 'high', kind: 'closes', body: 'rod', on: 'block', axis: about(50), from: 0, to: 2 * Math.PI, span },
    ],
    { bodies: new Map(['base', 'crank', 'rod', 'block'].map((id) => [id, {} as never])), sketches: new Map() }, () => undefined,
  );
  const span = { start: 0, end: 0 };
  const about = (x: number) => ({ kind: 'ref', ref: { kind: 'originAxis', axis: 'Z' }, at: [x, 0, 0] } as const);

  it('turns the crank until the part is under the pointer, also from the end of its stroke', () => {
    setMechanism(looped());
    setApart(0);
    expect(['crank', 'rod', 'block'].map((b) => driveOf(looped(), b)?.id)).toEqual(['turn', 'turn', 'turn']);
    const follow = gripPart('block', [50, 0, 0], above)!;
    for (const x of [48, 43, 36]) follow(x, 0);
    expect(posesNow(motionStore.getState()).get('block')![3]).toBeCloseTo(-14, 0);
  });
});

describe('a part that rests on a cam', () => {
  const made = make();
  const m: Mechanism = { ...made, drives: made.drives.filter((d) => d.id !== 'out'), rests: [{ id: 'lift', body: 'drawer', on: 'crank', drive: made.drives[1]!, span: { start: 0, end: 0 } }] };
  const contacts = [{ drive: made.drives[1]!, body: 'drawer', on: 'crank', lead: 'crank_turn', from: 0, step: Math.PI, values: [0, 20, 0] }];

  it('stays as drawn until its places are measured, and then goes with the cam and turns it when it is pulled', () => {
    setMechanism(m);
    setApart(0);
    setDrive('crank_turn', Math.PI);
    expect(posesNow(motionStore.getState()).get('drawer')![3]).toBe(0);
    // An answer that belongs to an earlier build is left out.
    setContacts(make(), contacts);
    expect(posesNow(motionStore.getState()).get('drawer')![3]).toBe(0);
    setContacts(m, contacts);
    expect(posesNow(motionStore.getState()).get('drawer')![3]).toBeCloseTo(20, 6);
    // The same build again changes nothing.
    setMechanism(m);
    expect(motionStore.getState().values.crank_turn).toBe(Math.PI);
    gripPart('drawer', [0, 0, 0], above)!(5, 0);
    expect(posesNow(motionStore.getState()).get('drawer')![3]).toBeCloseTo(5, 0);
  });
});

describe('dragging a part of the exploded view', () => {
  /** From the front and a little above: x to the right, z up, y up as well but short. */
  const front = (p: readonly [number, number, number]) => ({ x: 2 * p[0], y: -2 * p[2] - 0.8 * p[1] });
  beforeEach(() => {
    setMechanism(make());
    motionStore.setState({ apart: 1, steps: [{ body: 'base', offset: [0, 0, 0] }, { body: 'arm', offset: [0, 0, 20], out: 'Z', on: 'base' }, { body: 'knob', offset: [0, 0, 35], out: 'Z', on: 'arm' }] });
  });
  const offsetOf = (id: string): number[] => [3, 7, 11].map((i) => Math.round(posesNow(motionStore.getState()).get(id)![i]!));

  it('goes along the axis the pointer goes, takes along what sits on it, and is kept when it is let go', () => {
    const kept: unknown[] = [];
    const follow = gripPart('arm', [0, 0, 0], front, (body, by) => kept.push([body, by]))!;
    follow(3, -60);
    follow(9, -100);
    expect(offsetOf('arm')).toEqual([0, 0, 50]);
    expect(offsetOf('knob')).toEqual([0, 0, 65]);
    expect(kept).toEqual([]);
    follow(9, -100, true);
    expect(kept).toEqual([['arm', [0, 0, 50]]]);
  });

  it('keeps its direction once that is settled, and half apart it still ends under the pointer', () => {
    motionStore.setState({ apart: 0.5 });
    const follow = gripPart('arm', [0, 0, 0], front)!;
    follow(40, -20);
    follow(60, -200);
    expect(offsetOf('arm')).toEqual([30, 0, 10]);
    expect(motionStore.getState().byHand.get('arm')).toEqual([60, 0, 20]);
  });

  it('a part with a place of its own does not go along with the part it sits on', () => {
    placeByHand('knob', [40, 0, 0]);
    placeByHand('arm', [0, 0, 70]);
    expect([offsetOf('arm'), offsetOf('knob')]).toEqual([[0, 0, 70], [40, 0, 0]]);
    forgetByHand();
    expect([offsetOf('arm'), offsetOf('knob')]).toEqual([[0, 0, 20], [0, 0, 35]]);
  });
});

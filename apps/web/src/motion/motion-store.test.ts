import { describe, expect, it } from 'vitest';
import type { Drive } from '@cad/engine/moving';
import { cornersOf } from './run-exploded';
import { forgetSteps, motionStore, playedValue, posesNow, resetMotion, setApart, setDrive, setMechanism, settingText, togglePlay } from './motion-store';

const lid: Drive = { id: 'lid_hinge', body: 'lid', unit: 'angle', from: -2, to: 0 };
const wheel: Drive = { id: 'drive', body: 'wheel', unit: 'angle', from: 0, to: 2 * Math.PI };

describe('moving parts in the view', () => {
  it('a playing joint goes to and fro, and a wheel goes round', () => {
    // From closed (0, the end of its range) it first opens.
    expect(playedValue(lid, 0, 0)).toBeCloseTo(0);
    expect(playedValue(lid, 0, 1.5)).toBeCloseTo(-1);
    expect(playedValue(lid, 0, 3)).toBeCloseTo(-2);
    expect(playedValue(lid, 0, 4.5)).toBeCloseTo(-1);
    expect(playedValue(wheel, 0, 1.5)).toBeCloseTo(Math.PI);
    expect(playedValue(wheel, 0, 4.5)).toBeCloseTo(Math.PI);
  });
  it('a slider moves its body, a new build and Reset put everything back', () => {
    const slide = { joints: [{ id: 's', kind: 'slider' as const, body: 'cart', line: { point: [0, 0, 0] as const, dir: [1, 0, 0] as const } }], drives: [{ id: 's', body: 'cart', unit: 'length' as const, from: 0, to: 10 }], lost: [] };
    setMechanism(slide);
    expect(posesNow(motionStore.getState()).size).toBe(0);
    togglePlay('s');
    setDrive('s', 4);
    expect(motionStore.getState().playing).toBeNull();
    expect(posesNow(motionStore.getState()).get('cart')![3]).toBe(4);
    resetMotion();
    expect(posesNow(motionStore.getState()).size).toBe(0);
    setDrive('s', 4);
    setMechanism({ ...slide });
    expect(motionStore.getState().values).toEqual({});
  });
  it('says the setting in words', () => {
    expect(settingText(lid, -Math.PI / 2)).toBe('-90°');
    expect(settingText({ ...lid, unit: 'length' }, 12.34)).toBe('12.3 mm');
  });

  it('taking apart adds to what the joints do, and waits until the way out is known', () => {
    setMechanism({ joints: [{ id: 's', kind: 'slider', body: 'cart', line: { point: [0, 0, 0], dir: [1, 0, 0] } }], drives: [{ id: 's', body: 'cart', unit: 'length', from: 0, to: 10 }], lost: [] });
    setDrive('s', 4);
    setApart(0.5);
    expect(posesNow(motionStore.getState()).get('cart')!.filter((_, i) => i % 4 === 3)).toEqual([4, 0, 0]);
    motionStore.setState({ steps: [{ body: 'rail', offset: [0, 0, 0] }, { body: 'cart', out: 'Z', offset: [0, 0, 30], on: 'rail' }] });
    expect(posesNow(motionStore.getState()).get('cart')!.filter((_, i) => i % 4 === 3)).toEqual([4, 0, 15]);
    forgetSteps();
    expect(motionStore.getState()).toMatchObject({ apart: 0, steps: null });
    resetMotion();
  });

  it('gives the sampler three corners for each triangle', () => {
    expect([...cornersOf({ positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: Uint32Array.from([0, 2, 1]) })]).toEqual([0, 0, 0, 0, 1, 0, 1, 0, 0]);
  });
});

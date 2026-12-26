import { describe, expect, it } from 'vitest';
import { compileProgram } from '@cad/document';
import { isRod, NEW_GEARS, planGears, spotOf, usualFor, wheelsFor, type GearDraft } from './gear-forms';

const START = 'model("A")\n';
const plan = (p: Partial<GearDraft> = {}, source = START) => planGears({ ...NEW_GEARS, ...p }, source, new Map());

describe('gears from a window', () => {
  it('says what comes out, and makes a program without errors', () => {
    const p = plan();
    expect(p.facts).toEqual(['The two shafts are 45 mm apart.', 'One turn of the second one takes 2 turns of the first.']);
    expect(compileProgram(p.next!).diagnostics).toEqual([]);
    expect(plan({ kind: 'worm', ...usualFor('worm') }).facts).toEqual(['One turn of the second one takes 30 turns of the first.']);
    expect(plan({ kind: 'rack', ...usualFor('rack') }).facts).toEqual(['One turn moves the rack by 84.8 mm.']);
  });
  it('proposes a belt that keeps the pulleys apart, and passes on what the language says about a short one', () => {
    const p = plan({ kind: 'belt', ...usualFor('belt') });
    expect([p.refusal, p.belt]).toEqual([undefined, '160 mm']);
    expect(plan({ kind: 'belt', ...usualFor('belt'), belt: '80 mm' }).refusal).toMatch(/belt/i);
    expect(plan({ kind: 'belt', thick: '4 mm' }).errors.thick).toContain('6 mm');
  });
  it('says which field is wrong', () => {
    expect(plan({ teeth1: '2', teeth2: 'x', module: '-1 mm', at: ['a', '0 mm'] }).errors).toMatchObject({ teeth1: expect.any(String), teeth2: expect.any(String), module: expect.any(String), at0: expect.any(String) });
    expect(plan({ bore1: '', bore2: '' }).next).not.toContain('bore');
  });
  it('draws a planetary set, and says which numbers of teeth fit', () => {
    const set = { kind: 'planets' as const, ...usualFor('planets') };
    expect(plan(set)).toMatchObject({ errors: {}, facts: ['The ring has 45 teeth. One turn of the carrier takes 4 turns of the sun.'] });
    expect(plan(set).refusal).toBeUndefined();
    expect(plan({ ...set, teeth2: '16' }).errors.teeth2).toMatch(/15 or 18 fits/);
    expect(plan({ ...set, teeth1: '6', teeth2: '60' }).errors.teeth2).toMatch(/run into each other/);
    expect(plan({ ...set, bore2: '' }).errors.bore2).toMatch(/pin/);
  });
  it('adds a gear to one that is there', () => {
    const one = plan().next!;
    const wheel = wheelsFor(one, 'gears')[1]!;
    expect(wheelsFor(one, 'belt')).toEqual([]);
    const two = plan({ runsWith: wheel.ref, teeth2: '20', toward: '90 deg' }, one);
    expect(two.refusal).toBeUndefined();
    expect(two.facts[0]).toBe('The two shafts are 45 mm apart.');
    // Two of 20 teeth, 20.7 mm apart: 2 x 20.7 + 40 = 81.5 mm, so 90.
    const belt = plan({ kind: 'belt', ...usualFor('belt') }).next!;
    expect(plan({ kind: 'belt', runsWith: wheelsFor(belt, 'belt')[0]!.ref, teeth2: '20' }, belt)).toMatchObject({ errors: {}, belt: '90 mm' });
  });
  it('goes on the end of a rod, on top of a hole, and on the flat face that is clicked', () => {
    const round = (rod: boolean) => ({ diameter: 5, axis: 2 as const, low: [3, 4, 0] as const, high: [3, 4, 30] as const, rod });
    expect(spotOf(round(true), undefined, 8, false)).toEqual({ axis: 'Z', at: ['3 mm', '4 mm'], start: '22 mm', bore1: '5.1 mm' });
    expect(spotOf(round(false), undefined, 8, false)).toMatchObject({ start: '30 mm', bore1: '5 mm' });
    expect(spotOf(round(false), undefined, 8, true)).toMatchObject({ start: '-8 mm' });
    const wall = { body: 'b', face: {} as never, normal: [0, 0, 1] as const, middle: [10, 20, 6] as const };
    expect(spotOf(round(true), wall, 8, false)).toMatchObject({ at: ['3 mm', '4 mm'], start: '6 mm' });
    expect(spotOf(undefined, wall, 8, true)).toEqual({ axis: 'Z', at: ['10 mm', '20 mm'], start: '-2 mm' });
  });
  it('tells a rod from a hole by the way its triangles look', () => {
    const seat = { diameter: 2, axis: 2 as const, low: [0, 0, 0] as const, high: [0, 0, 1] as const };
    const positions = new Float32Array([1, 0, 0, 0, 1, 0, 0, 1, 1]);
    expect(isRod(seat, { positions, indices: new Uint32Array([0, 1, 2]) }, 0, 1)).toBe(true);
    expect(isRod(seat, { positions, indices: new Uint32Array([0, 2, 1]) }, 0, 1)).toBe(false);
  });
});

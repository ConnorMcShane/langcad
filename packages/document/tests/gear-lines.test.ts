import { describe, expect, it } from 'vitest';
import { compileProgram, drawnWheels, withGears, type GearChoice } from '../src/index';

const START = 'model("A")\n';
const NEW = { axis: 'Z', at: ['0 mm', '0 mm'], start: '0 mm', teeth: '20', bore: '5 mm', thick: '8 mm', module: '1.5 mm', long: '40 mm' } as const;
const choice = (p: Partial<GearChoice> = {}): GearChoice => ({ kind: 'gears', first: NEW, teeth: '40', bore: '8 mm', ...p });
const errors = (s: string): string[] => compileProgram(s).diagnostics.map((d) => `${d.code} ${d.message}`);

describe('gears as lines', () => {
  it('reads as a person would write it', () => {
    const s = withGears(START, choice());
    expect(s).toBe(`model("A")
param gear_tooth = 1.5 mm
param gear_thick = 8 mm
param drive_teeth = 20
param driven_teeth = 40
drive_gear_sketch = sketch(on: XY) {
  gear = gear(center: (0 mm, 0 mm), teeth: drive_teeth, module: gear_tooth)
  bore = circle(center: gear, diameter: 5 mm)
}
drive_gear = extrude(drive_gear_sketch, distance: gear_thick)
driven_gear_sketch = sketch(on: XY) {
  gear = gear(teeth: driven_teeth, meets: drive_gear_sketch.gear)
  bore = circle(center: gear, diameter: 8 mm)
}
driven_gear = extrude(driven_gear_sketch, distance: gear_thick)
gear_drive = gears(drive_gear, driven_gear)
`);
    expect(errors(s)).toEqual([]);
  });

  it.each(['X', 'Y', 'Z'] as const)('every kind compiles about %s, and a second one gets names of its own', (axis) => {
    const first = { ...NEW, axis, at: ['3 mm', '-5 mm'], start: '10 mm' } as const;
    for (const kind of ['gears', 'rack', 'belt', 'worm'] as const) {
      const c = choice({ kind, first, belt: '250 mm', ...(kind === 'rack' ? { teeth: '12', toward: '-90 deg' } : {}) });
      const once = withGears(START, c);
      expect([kind, errors(once)]).toEqual([kind, []]);
      const twice = withGears(once, c);
      expect([kind, errors(twice)]).toEqual([kind, []]);
      expect(compileProgram(twice).joints).toHaveLength(2);
    }
  });

  it('finds the wheels that are there, and adds one that runs with them', () => {
    const s = withGears(START, choice());
    const wheels = drawnWheels(s);
    expect(wheels.map((w) => [w.shape, w.ref, w.body])).toEqual([['gear', 'drive_gear_sketch.gear', 'drive_gear'], ['gear', 'driven_gear_sketch.gear', 'driven_gear']]);
    const train = withGears(s, choice({ first: wheels[1]!, teeth: '15', toward: '45 deg' }));
    expect(errors(train)).toEqual([]);
    expect(train).toContain('gear_drive_2 = gears(driven_gear, driven_gear_2)');
    const flipped = s.replace('extrude(driven_gear_sketch, distance: gear_thick)', 'extrude(driven_gear_sketch, distance: gear_thick, flip: true)');
    expect(withGears(flipped, choice({ first: drawnWheels(flipped)[1]!, teeth: '15' }))).toContain('driven_gear_2 = extrude(driven_gear_2_sketch, distance: gear_thick, flip: true)');
  });
});

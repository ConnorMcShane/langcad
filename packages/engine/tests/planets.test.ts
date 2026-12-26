// Ring gears, and planets that go round on a carrier: how far each turns follows from the teeth, and the teeth must never touch.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileProgram, withGears } from '@cad/document';
import { buildProgram, posesOf, put, RECIPES, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const deg = Math.PI / 180;
const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);
/** How far a body has turned about Z, in degrees. */
const turned = (b: Built, body: string, set: Record<string, number>): number => {
  const m = posesOf(b.mechanism, new Map(Object.entries(set).map(([k, v]) => [k, v * deg]))).get(body);
  return m ? Math.atan2(m[4]!, m[0]!) / deg : 0;
};
/** Sun 12, planet 18, ring 48: 60 can be divided by 3, and the carrier turns once for five turns of the sun. */
const gear = (name: string, inner: string): string => `${name}_s = sketch(on: XY) {\n${inner}\n}\n${name} = extrude(${name}_s, distance: 5 mm)\n`;
const SUN = gear('sun', '  t = gear(center: (0, 0), teeth: 12, module: 2 mm)');
const planet = (k: number, a: number): string => gear(`p${k}`, `  t = gear(teeth: 18, meets: sun_s.t, toward: ${a} deg)\n  bore = circle(center: (30 mm * cos(${a} deg), 30 mm * sin(${a} deg)), diameter: 6 mm)`);
const PLANETS = planet(1, 0) + planet(2, 120) + planet(3, 240);
const RING = gear('ring_gear', '  rim = circle(center: (0, 0), diameter: 116 mm)\n  t = gear(teeth: 48, inside: true, meets: p1_s.t, toward: 180 deg)');
const CARRIER = 'under = plane(XY, offset: -6 mm)\ncarrier_s = sketch(on: under) { r = circle(center: (0, 0), diameter: 80 mm) }\ncarrier = extrude(carrier_s, distance: 5 mm)\n';
const MIDDLE = 'axis: Z, at: (0, 0, 0)';
const ON_CARRIER = `carry = hinge(carrier, ${MIDDLE})\n${[1, 2, 3].map((k) => `h${k} = hinge(p${k}, on: carrier, axis: p${k}.side(bore))\n`).join('')}`;
const SUN_DRIVES = `turn = hinge(sun, ${MIDDLE})\n${[1, 2, 3].map((k) => `m${k} = gears(sun, p${k})\n`).join('')}`;
const ALL = `model("P")\n${SUN}${PLANETS}${RING}${CARRIER}`;
const build = (joints: string, shapes = ALL): Promise<Built> => buildProgram(engine, shapes + joints);
/** The bodies here have no pins, which is told, and is not what is tested. */
const touching = (b: Built): string[] => codes(b).filter((c) => ['PARTS_COLLIDE', 'PARTS_OVERLAP', 'JOINT_LOST'].includes(c));

describe('planets in a ring', () => {
  it('take the carrier round when the ring stands still, and no teeth touch', async () => {
    const b = await build(`${ON_CARRIER}${SUN_DRIVES}still = gears(p1, ring_gear)\n`);
    expect(touching(b)).toEqual([]);
    expect(b.mechanism.drives.map((d) => d.id)).toEqual(['turn']);
    expect(turned(b, 'carrier', { turn: 100 })).toBeCloseTo(20, 6);
    // Seen from outside, a planet rolls back in the ring: 48 / 18 turns against one of the carrier, less that one.
    for (const p of ['p1', 'p2', 'p3']) expect(turned(b, p, { turn: 100 })).toBeCloseTo(20 - (20 * 48) / 18, 6);
    expect(turned(b, 'ring_gear', { turn: 100 })).toBe(0);
    const middle = put(posesOf(b.mechanism, new Map([['turn', 450 * deg]])).get('p1')!, [30, 0, 0]);
    expect(middle[0]).toBeCloseTo(0, 6);
    expect(middle[1]).toBeCloseTo(30, 6);
  });

  it('whichever of the two is named first, in any order, and once or for each planet', async () => {
    for (const ring of ['still = gears(ring_gear, p1)\n', 'a1 = gears(p1, ring_gear)\na2 = gears(p2, ring_gear)\na3 = gears(p3, ring_gear)\n']) {
      const b = await build(`${ring}${SUN_DRIVES}${ON_CARRIER}`);
      expect(touching(b)).toEqual([]);
      expect(b.mechanism.drives.map((d) => d.id)).toEqual(['turn']);
      expect(turned(b, 'carrier', { turn: 100 })).toBeCloseTo(20, 6);
      expect(turned(b, 'p3', { turn: 100 })).toBeCloseTo(20 - (20 * 48) / 18, 6);
    }
  });

  it('turn the sun when the carrier is what is turned', async () => {
    const one = await build(`carry = hinge(carrier, ${MIDDLE})\nh1 = hinge(p1, on: carrier, axis: p1.side(bore))\nturn = hinge(sun, ${MIDDLE})\nstill = gears(p1, ring_gear)\nout = gears(p1, sun)\n`, `model("P")\n${SUN}${planet(1, 0)}${RING}${CARRIER}`);
    expect(touching(one)).toEqual([]);
    expect(one.mechanism.drives.map((d) => d.id)).toEqual(['carry']);
    expect(turned(one, 'sun', { carry: 20 })).toBeCloseTo(100, 6);
  });

  it('turn the ring when their carrier stands still, and both add up when nothing does', async () => {
    const held = [1, 2, 3].map((k) => `h${k} = hinge(p${k}, on: carrier, axis: p${k}.side(bore))\n`).join('');
    const still = await build(`${held}${SUN_DRIVES}ring_turn = hinge(ring_gear, ${MIDDLE})\nout = gears(p1, ring_gear)\n`);
    expect(touching(still)).toEqual([]);
    // The ring goes the way of its planet, and that against the sun.
    expect(turned(still, 'ring_gear', { turn: 100 })).toBeCloseTo(-25, 6);
    const free = await build(`${ON_CARRIER}${SUN_DRIVES}ring_turn = hinge(ring_gear, ${MIDDLE})\nout = gears(p1, ring_gear)\n`);
    expect(touching(free)).toEqual([]);
    expect(free.mechanism.drives.map((d) => d.id).sort()).toEqual(['carry', 'turn']);
    // All as one block, when sun and carrier turn alike.
    for (const p of ['p1', 'ring_gear']) expect(turned(free, p, { turn: 40, carry: 40 })).toBeCloseTo(40, 6);
  });

  it('slanted teeth fit as well', async () => {
    const b = await build(`${ON_CARRIER}${SUN_DRIVES}still = gears(p1, ring_gear)\n`, ALL.replace('teeth: 12, module: 2 mm', 'teeth: 12, module: 2 mm, helix: 20 deg'));
    expect(touching(b)).toEqual([]);
  });
});

describe('a ring that does not fit', () => {
  it('is found out by its teeth, with the rule for the number of them', async () => {
    const b = await build(`${ON_CARRIER}${SUN_DRIVES}still = gears(p1, ring_gear)\n`, ALL.replace('  t = gear(teeth: 48, inside: true, meets: p1_s.t, toward: 180 deg)', '  t = gear(center: (0, 0), teeth: 48, inside: true, module: 2 mm, start: 3 deg)'));
    const hit = b.report.diagnostics.find((d) => d.code.startsWith('PARTS_') && d.message.includes('ring_gear'));
    expect(hit?.hint).toMatch(/teeth of the sun and twice those of a planet/);
  });

  it('without a carrier that turns, it says that one is needed', async () => {
    const b = await build(`h1 = hinge(p1, on: carrier, axis: p1.side(bore))\nturn = hinge(sun, on: ring_gear, ${MIDDLE})\nm1 = gears(sun, p1)\nstill = gears(p1, ring_gear)\n`);
    expect(b.report.diagnostics.find((d) => d.code === 'JOINT_LOST')?.message).toMatch(/'ring_gear' stands still.*sit on a carrier that turns/);
  });

  it('is refused when it is too small, or when both have their teeth inside', () => {
    const said = (s: string): string[] => compileProgram(s).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    expect(said(ALL)).toEqual([]);
    expect(said(ALL.replace('teeth: 48', 'teeth: 18'))[0]).toBe('BAD_SIZE');
    expect(said(`${ALL}two = sketch(on: XY) {\n  t = gear(teeth: 60, inside: true, meets: ring_gear_s.t)\n}\n`)).toEqual(['BAD_SIZE']);
  });
});

it('the window draws a set that runs, whichever way its axis goes', async () => {
  for (const axis of ['X', 'Y', 'Z'] as const) {
    const source = withGears('model("W")\n', { kind: 'planets', first: { axis, at: ['10 mm', '-20 mm'], start: '5 mm', teeth: '18', bore: '8 mm', thick: '8 mm', module: '1.5 mm', long: '' }, teeth: '12', bore: '5 mm' });
    const b = await buildProgram(engine, source);
    expect(b.report.diagnostics.filter((d) => d.severity === 'error' || ['PARTS_COLLIDE', 'PARTS_OVERLAP', 'JOINT_LOST', 'NO_WAY_IN'].includes(d.code)), axis).toEqual([]);
    expect(b.mechanism.drives.map((d) => d.id)).toEqual(['sun_turn']);
    const m = posesOf(b.mechanism, new Map([['sun_turn', 100 * deg]])).get('carrier')!;
    // The ring has 42 teeth: 18 / (18 + 42).
    expect(Math.acos((m[0]! + m[5]! + m[10]! - 1) / 2) / deg).toBeCloseTo(30, 6);
    // A second set gets names of its own.
    expect(compileProgram(withGears(source, { kind: 'planets', first: { axis, at: ['200 mm', '0 mm'], start: '0 mm', teeth: '18', thick: '8 mm', module: '1.5 mm', long: '' }, teeth: '12', bore: '5 mm' })).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  }
});

it('the worked example runs, and can be put together', async () => {
  const b = await buildProgram(engine, RECIPES.find((r) => r.name === 'planetary-gears')!.program);
  expect(codes(b)).toEqual([]);
  expect(turned(b, 'carrier', { turn: 160 })).toBeCloseTo(40, 6);
});

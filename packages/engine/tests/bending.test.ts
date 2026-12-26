// Cables on parts that move: each end stays on its part, the cable gives way between them, and one that cannot reach is reported.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, posesOf, put } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';
import { tubeAlong } from '../src/bending';
import { bentCables } from '../src/moving';
import { volumeOf } from '../src/files/testing';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

/** A box with an arm that turns on its top, and a cable from one to the other. */
const ARM = (via: string): string => `model("Arm")
base_s = sketch(on: XY) { r = rect(center: (0, 0), size: (40, 40)) }
base = extrude(base_s, distance: 20 mm)
top = plane(XY, offset: 21 mm)
arm_s = sketch(on: top) { r = rect(corner: (-5, -5), size: (65, 10)) }
arm = extrude(arm_s, distance: 5 mm)
lead = cable(from: (15, 15, 20), to: (50, 5, 23.5), via: [${via}], diameter: 2 mm)
turn = hinge(arm, on: base, axis: Z, from: -90 deg, to: 90 deg)
`;
const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(...a.map((x, k) => x - b[k]!));

describe('a cable between two parts that move', () => {
  it('stays on both parts, and lies as it is drawn when nothing has moved', async () => {
    const b = await buildProgram(engine, ARM('(15, 15, 40), (50, 25, 40), (50, 25, 23.5)'));
    expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const [c] = b.mechanism.cables!;
    expect([c!.from, c!.to]).toEqual(['base', 'arm']);
    expect(bentCables(b.mechanism, posesOf(b.mechanism, new Map([['turn', 0]]))).size).toBe(0);
    const poses = posesOf(b.mechanism, new Map([['turn', Math.PI / 3]]));
    const way = bentCables(b.mechanism, poses).get('lead')!.way;
    expect(far(way[0]!, [15, 15, 20])).toBeLessThan(1e-6);
    expect(far(way.at(-1)!, put(poses.get('arm')!, [50, 5, 23.5]))).toBeLessThan(1e-6);
    // It is one cable still: no two places after each other jump apart.
    expect(Math.max(...way.slice(1).map((p, i) => far(p, way[i]!)))).toBeLessThan(6);
  });

  it('is reported when its ends go further apart than it is long, and not when it is long enough', async () => {
    const short = await buildProgram(engine, ARM(''));
    const said = short.report.diagnostics.find((d) => d.code === 'CABLE_SHORT');
    expect(said?.message).toMatch(/'lead' is 37 mm long, and with 'turn' at -90 deg its ends are 6\d mm apart/);
    const long = await buildProgram(engine, ARM('(15, 15, 40), (50, 25, 40), (50, 25, 23.5)'));
    expect(long.report.diagnostics.map((d) => d.code)).not.toContain('CABLE_SHORT');
  });
});

it('the drawn cable is a closed tube of the right thickness, with its outside out', () => {
  const t = tubeAlong([[0, 0, 0], [10, 0, 0], [20, 5, 0], [30, 5, 8]], 2, 48);
  const long = 10 + Math.hypot(10, 5) + Math.hypot(10, 8);
  const volume = volumeOf(t.positions, t.indices);
  expect(volume).toBeGreaterThan(0.9 * Math.PI * long);
  expect(volume).toBeLessThan(1.02 * Math.PI * long);
});

it('the wires to the head of the robot go with it, and those in its body stay', async () => {
  const b = await buildProgram(engine, readFileSync(new URL('../examples/rusty-robot.cad', import.meta.url), 'utf8'));
  const drive = b.mechanism.drives.find((d) => d.id === 'neck_turn')!;
  const bent = [...bentCables(b.mechanism, posesOf(b.mechanism, new Map([[drive.id, drive.to]]))).keys()].sort();
  expect(bent).toEqual(['head_wires', 'lights_link', 'lights_wire']);
}, 180_000);

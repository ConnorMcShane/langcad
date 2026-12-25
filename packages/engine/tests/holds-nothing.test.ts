// A screw that holds nothing, and a hinge that turns about the shaft of the motor it is on.
import { jointLines } from '@cad/document';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgram, type Built } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const codes = (b: Built): string[] => b.report.diagnostics.map((d) => d.code);
const plate = (hole: number, screw: string): string => `model("Plate")
s = sketch(on: XY) {
  r = rect(center: (0, 0), size: (40, 30))
  h = circle(center: (0, 0), diameter: ${hole})
}
plate = extrude(s, distance: 6 mm)
bolt = screw(${screw})
`;

describe('a screw whose head lies on nothing', () => {
  it('is told, with its place', async () => {
    const { report } = await buildProgram(engine, plate(3.4, '"M3", length: 8 mm, at: (0, 0, 8)'));
    expect(report.diagnostics.map((d) => d.message)).toEqual(["the head of the screw 'bolt' at (0, 0, 8) lies on nothing"]);
    expect(codes(await buildProgram(engine, plate(3.4, '"M3", length: 8 mm, at: (0, 0, 60)')))).toEqual(['HOLDS_NOTHING']);
  });

  it('is not said of one that lies on its part, also over a wide hole or with a sunk head', async () => {
    expect(codes(await buildProgram(engine, plate(3.4, '"M3", length: 8 mm, at: (0, 0, 6)')))).toEqual([]);
    expect(codes(await buildProgram(engine, plate(4.2, '"M3", length: 8 mm, at: (0, 0, 6)')))).toEqual([]);
    expect(codes(await buildProgram(engine, plate(3.4, '"M3", length: 8 mm, at: (0, 0, 0), facing: -Z')))).toEqual([]);
    const sunk = plate(3.4, '"M3", length: 8 mm, head: countersunk, at: (0, 0, 6)').replace('bolt =', 'cone = chamfer(edge(plate.top, plate.side(h)), distance: 1.66 mm)\nbolt =');
    expect(codes(await buildProgram(engine, sunk))).toEqual([]);
  });

  it('is not said of a set screw, which holds by its thread', async () => {
    expect(codes(await buildProgram(engine, plate(3, '"M3", length: 8 mm, at: (0, 0, 10)')))).not.toContain('HOLDS_NOTHING');
  });
});

describe('a hinge on a motor', () => {
  const wheel = (at: string, joint: string): string => `model("Drive")
drive = motor("NEMA17", at: ${at}, facing: -Y)
p = plane(XZ, offset: 6 mm)
s = sketch(on: p) {
  rim = circle(center: (10, 5), diameter: 40)
  bore = circle(center: (10, 5), diameter: 5)
}
wheel = extrude(s, distance: 8 mm)
${joint}
`;

  it('turns about its shaft when no axis is given, as with the axis written out', async () => {
    const short = await buildProgram(engine, wheel('(10, 0, 5)', 'turn = hinge(wheel, on: drive)'));
    const long = await buildProgram(engine, wheel('(10, 0, 5)', 'turn = hinge(wheel, on: drive, axis: -Y, at: (10, 0, 5))'));
    expect(codes(short)).toEqual([]);
    expect(short.compiled.joints.map((j) => ({ ...j, span: 0 }))).toEqual(long.compiled.joints.map((j) => ({ ...j, span: 0 })));
    expect(jointLines(wheel('(10, 0, 5)', 'turn = hinge(wheel, on: drive)'))[0]).toMatchObject({ axis: '-Y', at: '(10, 0, 5)' });
  });

  it('needs the axis when there is more than one shaft, when the motor was moved, and on any other part', async () => {
    for (const [at, joint, says] of [
      ['[(10, 0, 5), (90, 0, 5)]', 'turn = hinge(wheel, on: drive)', /more than one motor/],
      ['(10, 0, 5)', 'up = move(drive, by: (0, 0, 3))\nturn = hinge(wheel, on: drive)', /was moved by 'up'/],
      ['(10, 0, 5)', 'turn = hinge(drive, on: wheel)', /needs axis/],
    ] as const) {
      const { report } = await buildProgram(engine, wheel(at, joint));
      expect(report.diagnostics.map((d) => `${d.code} ${d.message}`).join()).toMatch(says);
    }
  });
});

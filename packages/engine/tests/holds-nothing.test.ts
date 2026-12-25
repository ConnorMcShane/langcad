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

describe('parts on a sketch', () => {
  // The same block, lying flat with places in space, and tipped by 40 degrees with places in its sketch.
  const block = (at: string, more = ''): string => `model("Block")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (40, 30)) }
block = extrude(s, distance: 10 mm)
${more}
holes = hole(marks, diameter: 3.4 mm, through: true)
bolts = screw("M3", length: 10 mm, ${at})
nuts = nut("M3", ${at.replace(/at: marks$/, 'at: unders').replace(/, 10\)/g, ', 0)')}${at.includes('marks') ? '' : ', facing: -Z'})
`;
  const marks = 'marks = sketch(on: block.top) {\n  a = point((10, 5))\n  b = point((-10, 5))\n}\nunders = sketch(on: block.bottom, x: X) {\n  a = point((10, -5))\n  b = point((-10, -5))\n}';

  it('sit at the same places as with the numbers written out, and are counted', async () => {
    const [drawn, written] = [await buildProgram(engine, block('at: marks', marks)), await buildProgram(engine, block('at: [(10, 5, 10), (-10, 5, 10)]', marks))];
    for (const b of [drawn, written]) expect(codes(b)).toEqual([]);
    expect(drawn.report.parts).toEqual(written.report.parts);
    for (const [i, x] of drawn.report.bodies.entries()) {
      const y = written.report.bodies[i]!;
      [...x.min, ...x.max].forEach((v, k) => expect(v).toBeCloseTo([...y.min, ...y.max][k]!, 4));
      expect(x.volume).toBeCloseTo(y.volume!, 3);
    }
  });

  it('face out of a front that leans, follow it when it changes, and come off that way', async () => {
    const desk = (top: number, extra = ''): string => `model("Desk")
param top = ${top} mm
side = sketch(on: YZ) { o = path((0, 0), (60, 0), (60, top), (0, 20)) }
desk = extrude(side, distance: 80 mm, symmetric: true)
front = sketch(on: desk.side(o_3), x: X) { a = circle(center: (0, 45), diameter: 3.4) }
hole_a = extrude(front, through: true, cut: desk)
bolt = screw("M3", length: 8 mm, at: front.a${extra})
`;
    for (const top of [50, 80]) {
      const b = await buildProgram(engine, desk(top));
      expect(codes(b)).toEqual([]);
      const step = b.report.fit.find((s) => s.body === 'bolt')!;
      const slope = Math.hypot(60, top - 20);
      step.dir!.forEach((x, k) => expect(x).toBeCloseTo([0, -(top - 20) / slope, 60 / slope][k]!, 4));
    }
    // The other way round its head is inside the desk.
    expect(codes(await buildProgram(engine, desk(50, ', flip: true')))).toContain('PARTS_OVERLAP');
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

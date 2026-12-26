import { describe, expect, it } from 'vitest';
import { compileProgram, jointLines, withJoint, withoutJoint } from '../src';

const BOX = `model("Box")
param open = 110 deg
a = sketch(on: XY) { r = rect(center: (0, 0), size: (40, 30)) }
base = extrude(a, distance: 10 mm)
b = sketch(on: base.top) { r = rect(center: (0, 0), size: (40, 30)) }
lid = extrude(b, distance: 3 mm)
# The lid opens to the back.
lid_hinge = hinge(lid, on: base, axis: X, at: (0, 15, 10), to: open) # wide
`;

describe('the joints of a program as lines', () => {
  it('reads what is written, with parameters as they are', () => {
    expect(jointLines(BOX)).toEqual([{ id: 'lid_hinge', kind: 'hinge', body: 'lid', other: 'base', axis: 'X', at: '(0, 15, 10)', to: 'open', span: expect.anything() }]);
  });
  it('writes the same line back, and changes one without touching the rest', () => {
    const [{ span: _, ...line }] = jointLines(BOX) as [ReturnType<typeof jointLines>[number]];
    expect(withJoint(BOX, line, 'lid_hinge')).toBe(BOX);
    const slid = withJoint(BOX, { id: 'lid_slide', kind: 'slider', body: 'lid', other: 'base', axis: '-Y', to: '20 mm' }, 'lid_hinge');
    expect(slid).toBe(BOX.replace(/lid_hinge = .*\)/, 'lid_slide = slider(lid, on: base, along: -Y, to: 20 mm)'));
    expect(compileProgram(slid).ok).toBe(true);
  });
  it('adds one at the end and takes it away again', () => {
    const none = withoutJoint(BOX, 'lid_hinge').replace(' # wide', '');
    expect(jointLines(none)).toEqual([]);
    const fixed = withJoint(none, { id: 'lid_fit', kind: 'attach', body: 'lid', other: 'base' });
    expect(fixed.endsWith('\nlid_fit = attach(lid, to: base)\n')).toBe(true);
    expect(jointLines(fixed)).toMatchObject([{ kind: 'attach', body: 'lid', other: 'base' }]);
    expect(withoutJoint(fixed, 'lid_fit')).toBe(`${none.trimEnd()}\n`);
  });

  it('keeps the words of a line, and replaces only what was changed in the window', () => {
    const program = `model("M")
s = sketch(on: XY) { r = rect(center: (0, 0), size: (40, 40)) }
plate = extrude(s, distance: 5 mm)
drive = motor("SG90", at: (0, 0, 0))
high = plane(XY, offset: 30 mm)
t = sketch(on: high) { c = circle(center: (0, 0), diameter: 20) }
disc = extrude(t, distance: 3 mm)
turn = hinge(disc, on: drive, from: -120 deg, to: 120 deg)   # by hand
`;
    expect(compileProgram(program).diagnostics).toEqual([]);
    const was = jointLines(program).find((j) => j.id === 'turn')!;
    expect(was.axis).toBe('Z');
    expect(withJoint(program, was, 'turn', was)).toBe(program);
    expect(withJoint(program, { ...was, to: '90 deg' }, 'turn', was)).toBe(program.replace('to: 120 deg', 'to: 90 deg'));
    expect(withJoint(program, { ...was, axis: '-Z' }, 'turn', was)).toMatch(/turn = hinge\(disc, on: drive, axis: -Z, at: \(.*\), from: -120 deg, to: 120 deg\) {3}# by hand/);
  });
});

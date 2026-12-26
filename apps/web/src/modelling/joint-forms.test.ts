import { describe, expect, it } from 'vitest';
import { ANGLE, compileProgram, jointLines, withJoint, type JointLine, type TopoRef } from '@cad/document';
import { envFromValues } from './feature-forms';
import { buildJoint, draftFromJoint, jointName, NEW_JOINT, rangeFor, readClicks, type JointDraft, type JointPick } from './joint-forms';

const SOURCE = `model("Box")
param open = 110 deg
a = sketch(on: XY) {
  r = rect(center: (0, 0), size: (40, 30))
  bore = circle(center: (0, 0), diameter: 8)
}
base "Base box" = extrude(a, distance: 10 mm)
b = sketch(on: base.top) { r = rect(center: (0, 0), size: (40, 30)) }
lid = extrude(b, distance: 3 mm)
`;
const doc = compileProgram(SOURCE).document;
const env = envFromValues(doc, new Map(doc.parameters.map((p) => [p.id, { kind: 'num', value: 1.92, dim: ANGLE }])) as never);
const face = (featureId: string, key: string, geom: string, axis: [number, number, number]): TopoRef => ({ featureId, type: 'face', key, cardinality: 'one', fingerprint: { type: 'face', geom, centroid: [0, 0, 0], axis } });
const REFS: Record<string, TopoRef> = {
  bore: face('base', 'base/lat:bore', 'cylinder', [0, 0, 1]),
  front: face('base', 'base/lat:r_bottom', 'plane', [0, -1, 0]),
  top: face('lid', 'lid/cap:top', 'plane', [0, 0, 1]),
};
const click = (key: string): JointPick => ({ kind: 'face', bodyId: REFS[key]!.featureId, index: 0, key });
const read = (d: JointDraft, ...keys: string[]) => readClicks(d, keys.map(click), (p) => REFS[p.key]);
const build = (d: JointDraft, ...keys: string[]) => buildJoint(d, read(d, ...keys), doc, env, new Set(['a', 'base', 'b', 'lid']));

describe('a joint from clicks', () => {
  it('turns the first part about a round face, whichever part that is on', () => {
    expect(build(NEW_JOINT, 'bore', 'top')).toEqual({ ok: true, line: { id: 'base_box_hinge', kind: 'hinge', body: 'base', other: 'lid', axis: 'base.side(bore)' } });
    expect(build(NEW_JOINT, 'top', 'bore')).toMatchObject({ ok: true, line: { id: 'lid_hinge', body: 'lid', other: 'base', axis: 'base.side(bore)' } });
    expect(build(NEW_JOINT, 'top', 'front')).toMatchObject({ ok: false, errors: { axis: expect.stringContaining('hole or a rod') } });
  });
  it('slides the way the clicked face looks', () => {
    const d: JointDraft = { ...NEW_JOINT, kind: 'slider', ...rangeFor('slider') };
    expect(build(d, 'front', 'top')).toMatchObject({ ok: true, line: { kind: 'slider', body: 'base', axis: '-Y', to: '20 mm' } });
    expect(build({ ...d, from: '20 mm' }, 'front')).toMatchObject({ ok: false, errors: { distance: expect.stringContaining('more than From') } });
  });
  it('keeps parameters and limits, and compiles', () => {
    const d: JointDraft = { ...NEW_JOINT, body: 'lid', other: 'base', way: 'X', at: ['0', '15 mm', '10 mm'], round: false, to: 'open' };
    const r = build(d);
    expect(r).toMatchObject({ ok: true, line: { axis: 'X', at: '(0 mm, 15 mm, 10 mm)', to: 'open' } });
    const text = withJoint(SOURCE, (r as { line: JointLine }).line);
    expect(compileProgram(text).ok).toBe(true);
    const again = draftFromJoint(jointLines(text)[0]!);
    expect(again).toEqual({ ...d, name: 'lid_hinge', at: ['0 mm', '15 mm', '10 mm'] });
  });
  it('keeps the axis of a joint that is changed until another face is clicked', () => {
    const d = draftFromJoint({ id: 'j', kind: 'hinge', body: 'base', axis: 'base.side(bore)' });
    expect(d).toMatchObject({ kept: 'base.side(bore)', round: true });
    expect(build(d)).toEqual({ ok: true, line: { id: 'j', kind: 'hinge', body: 'base', axis: 'base.side(bore)' } });
  });
  it('needs both parts to fix one to the other, and another name when one is taken', () => {
    expect(build({ ...NEW_JOINT, kind: 'attach' }, 'top')).toMatchObject({ ok: false, errors: { faces: expect.any(String) } });
    expect(build({ ...NEW_JOINT, kind: 'attach' }, 'top', 'front')).toMatchObject({ ok: true, line: { id: 'lid_fit', kind: 'attach', body: 'lid', other: 'base' } });
    expect(build({ ...NEW_JOINT, kind: 'rests' }, 'top')).toMatchObject({ ok: false, errors: { faces: expect.any(String) } });
    expect(jointName(doc, { kind: 'attach', body: 'lid' }, new Set(['lid_fit']))).toBe('lid_fit_2');
  });
});

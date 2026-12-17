import { describe, expect, it } from 'vitest';
import type { ReferencePlaneFeature } from '@cad/document';
import { baseChoices, baseKey, distanceExpr, readDistance, axisPickRefusal, baseNormal, defaultOriginAxis, originAxisFits, plainPlaneReason, blockedWords } from './plane-form';

describe('distanceExpr and readDistance', () => {
  it('a flip is the negated expression, and reads back as the same text with the flip on', () => {
    expect(distanceExpr(' 20 mm ', false)).toBe('20 mm');
    expect(distanceExpr('20 mm', true)).toBe('-(20 mm)');
    expect(readDistance('-(20 mm)')).toEqual({ text: '20 mm', flip: true });
    expect(readDistance('gap * 2')).toEqual({ text: 'gap * 2', flip: false });
  });
  it('an expression that is only negated once in the middle is not read as a flip', () => {
    expect(readDistance('-(a) + (b)')).toEqual({ text: '-(a) + (b)', flip: false });
  });
});

describe('baseChoices', () => {
  const offset: ReferencePlaneFeature = {
    id: 'lift',
    name: 'Lift',
    kind: 'referencePlane',
    suppressed: false,
    spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: '20 mm' } },
  };
  it('offers the three origin planes, then the offset planes built before', () => {
    const choices = baseChoices([offset]);
    expect(choices.map((c) => c.label)).toEqual(['Top', 'Front', 'Right', 'Lift']);
    expect(choices[3]!.plane).toEqual({ kind: 'referencePlane', featureId: 'lift' });
  });
  it('a face is not in the list, and has no key', () => {
    expect(baseKey({ kind: 'origin', plane: 'XZ' })).toBe('origin:XZ');
    expect(baseKey({ kind: 'referencePlane', featureId: 'lift' })).toBe('ref:lift');
    expect(baseKey({ kind: 'face', target: 'blk', face: { key: 'k' } } as never)).toBeNull();
  });
});

describe('angled plane axis rules', () => {
  it('starts with an axis that lies in the base: X for Top and Front, Y for Right', () => {
    expect(defaultOriginAxis(baseNormal({ kind: 'origin', plane: 'XY' }, new Map()))).toBe('X');
    expect(defaultOriginAxis(baseNormal({ kind: 'origin', plane: 'XZ' }, new Map()))).toBe('X');
    expect(defaultOriginAxis(baseNormal({ kind: 'origin', plane: 'YZ' }, new Map()))).toBe('Y');
  });

  it('offers only the origin axes that lie in the base', () => {
    expect(originAxisFits([0, 0, 1], 'Z')).toBe(false);
    expect(originAxisFits([0, 0, 1], 'X')).toBe(true);
    expect(originAxisFits([0, 1, 0], 'Y')).toBe(false);
    expect(originAxisFits([0, 1, 0], 'Z')).toBe(true);
    expect(originAxisFits(null, 'Z')).toBe(true);
  });

  it('reads a reference plane normal from its frame, and a face normal from its topology', () => {
    const frames = new Map([['pl_1', { normal: [1, 0, 0] }]]);
    expect(baseNormal({ kind: 'referencePlane', featureId: 'pl_1' }, frames)).toEqual([1, 0, 0]);
    expect(baseNormal({ kind: 'referencePlane', featureId: 'missing' }, frames)).toBeNull();
    const face = { kind: 'face', target: 'b1', face: { fingerprint: { axis: [0, 0, 1] } } } as unknown as Parameters<typeof baseNormal>[0];
    expect(baseNormal(face, frames)).toEqual([0, 0, 1]);
  });

  it('accepts straight and circular edges, and cylinder and cone faces; refuses flat faces in plain words', () => {
    expect(axisPickRefusal('edge', 'line')).toBeNull();
    expect(axisPickRefusal('edge', 'circle')).toBeNull();
    expect(axisPickRefusal('face', 'cylinder')).toBeNull();
    expect(axisPickRefusal('face', 'cone')).toBeNull();
    expect(axisPickRefusal('face', 'plane')).toMatch(/^That face is flat, so it gives no axis\./);
    expect(axisPickRefusal('edge', 'bspline')).toMatch(/neither straight nor circular/);
  });

  it('turns the document reason into a plain sentence', () => {
    expect(plainPlaneReason('plane "Plane 2": its axis must lie parallel to the plane it is measured from')).toBe('Its axis must lie parallel to the plane it is measured from.');
    expect(plainPlaneReason('plane "Plane 3": the angle must not be zero')).toBe('The angle must not be zero.');
    expect(plainPlaneReason('   ')).toBe('The plane cannot be built.');
  });

  it('names the features that block a plane', () => {
    const doc = { features: [{ id: 'f1', name: 'Extrude 1' }] } as unknown as Parameters<typeof blockedWords>[1];
    expect(blockedWords(['f:f1'], doc)).toBe('Blocked by Extrude 1. This plane cannot build until the feature above it is fixed.');
    expect(blockedWords([], doc)).toBe('Blocked by a feature above it. This plane cannot build until that feature is fixed.');
  });
});

import { describe, expect, it } from 'vitest';
import { emptyDocument, type HoleFeature, type ModelDocument } from '@cad/document';
import { buildHole, defaultHoleDraft, draftFromHole, headValuesFor, holeFieldOf, screwDiameter, screwOf, type HoleDraft } from './hole-forms';
import { SCREW_HEADS, SCREW_HEAD_SOURCE, socketHeadWidthOf } from './screw-heads';
import type { BuildContext } from './feature-forms';
import { CUSTOM_SIZE } from './hole-forms';

const ctx = (doc: ModelDocument = emptyDocument()): BuildContext => ({ doc, featureId: 'h1', env: new Map(), refOf: () => undefined });

function ready(patch: Partial<HoleDraft> = {}): HoleDraft {
  return { ...defaultHoleDraft('Holes', 'blk'), sketchId: 'sk', points: ['p1', 'p2'], ...patch };
}

describe('screw sizes', () => {
  it('fills the diameter from the ISO table: clearance by fit, tapping drill for tapped size', () => {
    expect(screwDiameter('M5', 'normal')).toBe('5.5 mm');
    expect(screwDiameter('M5', 'close')).toBe('5.3 mm');
    expect(screwDiameter('M5', 'loose')).toBe('5.8 mm');
    expect(screwDiameter('M5', 'tapped')).toBe('4.2 mm');
    expect(screwDiameter('M5', 'insert')).toBe('6.5 mm');
    expect(screwDiameter('M8', 'insert')).toBeUndefined();
    expect(screwOf('4 mm')).toEqual({ size: 'M3', fit: 'insert' });
    expect(screwDiameter('M99', 'normal')).toBeUndefined();
  });

  it('reads a table diameter back as its size and fit, and any other value as custom', () => {
    expect(screwOf('5.5 mm')).toEqual({ size: 'M5', fit: 'normal' });
    expect(screwOf('4.2')).toEqual({ size: 'M5', fit: 'tapped' });
    expect(screwOf('5.6 mm')).toBeNull();
    expect(screwOf('d_hole')).toBeNull();
  });
});

describe('buildHole', () => {
  it('builds a through hole with the table diameter and the points of one sketch', () => {
    const r = buildHole(ready(), ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature).toMatchObject({ kind: 'hole', target: 'blk', sketchId: 'sk', points: ['p1', 'p2'], diameter: { expr: '5.5 mm' }, depth: { kind: 'through' } });
    expect(r.feature.head).toBeUndefined();
    expect(r.feature.flip).toBeUndefined();
  });

  it('builds a counterbore, a countersink, a blind hole with a drill point, and a reversed hole', () => {
    const cb = buildHole(ready({ head: 'counterbore', headDiameter: '9.5 mm', headDepth: '5 mm', depth: 'blind', depthValue: '8 mm', drillPoint: true, drillAngle: '118 deg', reverse: true }), ctx());
    expect(cb.ok && cb.feature).toMatchObject({
      head: { kind: 'counterbore', diameter: { expr: '9.5 mm' }, depth: { expr: '5 mm' } },
      depth: { kind: 'blind', depth: { expr: '8 mm' }, drillPointAngle: { expr: '118 deg' } },
      flip: true,
    });
    const cs = buildHole(ready({ head: 'countersink', headDiameter: '10 mm', headAngle: '90 deg' }), ctx());
    expect(cs.ok && cs.feature.head).toEqual({ kind: 'countersink', diameter: { expr: '10 mm' }, angleDeg: { expr: '90 deg' } });
  });

  it('explains each problem beside its field, in words', () => {
    const none = buildHole(ready({ points: [], sketchId: '' }), ctx());
    expect(!none.ok && none.errors.points).toMatch(/Choose at least one point/);
    const noBody = buildHole(ready({ target: '' }), ctx());
    expect(!noBody.ok && noBody.errors.target).toBe('Choose the body to drill.');
    const zero = buildHole(ready({ diameter: '0 mm' }), ctx());
    expect(!zero.ok && zero.errors.diameter).toMatch(/greater than 0/);
    const angle = buildHole(ready({ depth: 'blind', depthValue: '5 mm', drillPoint: true, drillAngle: '200 deg' }), ctx());
    expect(!angle.ok && angle.errors.drillAngle).toMatch(/between 0 and 180/);
    const cs = buildHole(ready({ head: 'countersink', headAngle: '0 deg' }), ctx());
    expect(!cs.ok && cs.errors.headAngle).toMatch(/between 0 and 180/);
  });

  it('accepts a parameter name in every size', () => {
    const env = new Map([['d_hole', { kind: 'num', value: 5.2, dim: { length: 1, angle: 0 } }]]) as unknown as BuildContext['env'];
    const r = buildHole(ready({ diameter: 'd_hole' }), { ...ctx(), env });
    expect(r.ok && r.feature.diameter).toEqual({ expr: 'd_hole' });
  });
});

describe('draftFromHole', () => {
  it('reopens an edited hole with its stored values', () => {
    const feature: HoleFeature = {
      id: 'h1', name: 'Holes', kind: 'hole', suppressed: false, target: 'blk', sketchId: 'sk', points: ['p1'], flip: true,
      diameter: { expr: '3.4 mm' }, depth: { kind: 'blind', depth: { expr: '6 mm' }, drillPointAngle: { expr: '118 deg' } },
      head: { kind: 'countersink', diameter: { expr: '6.5 mm' }, angleDeg: { expr: '90 deg' } },
    };
    const d = draftFromHole(feature);
    expect(d).toMatchObject({ size: 'M3', fit: 'normal', diameter: '3.4 mm', head: 'countersink', headDiameter: '6.5 mm', depth: 'blind', depthValue: '6 mm', drillPoint: true, drillAngle: '118 deg', reverse: true, points: ['p1'] });
  });
});

describe('holeFieldOf', () => {
  it('places engine codes beside their fields', () => {
    expect(holeFieldOf('HOLE_HEAD_SIZE', 'counterbore', '')).toBe('headDiameter');
    expect(holeFieldOf('HOLE_DEPTH', 'counterbore', '')).toBe('headDepth');
    expect(holeFieldOf('HOLE_ANGLE', 'simple', '')).toBe('drillAngle');
    expect(holeFieldOf('NON_POSITIVE', 'simple', 'hole "h": the depth must be greater than zero')).toBe('depth');
    expect(holeFieldOf('NO_TARGET_BODY', 'simple', '')).toBe('target');
    expect(holeFieldOf('SOMETHING_ELSE', 'simple', '')).toBeUndefined();
  });
});

describe('screw head tables', () => {
  it('takes the countersink diameter from ISO 10642 and the counterbore from the sourced tables; a size with none leaves them to the user', () => {
    expect(headValuesFor('M5', 'countersink')).toEqual({ headDiameter: '11.2 mm', headAngle: '90 deg' });
    expect(headValuesFor('M5', 'counterbore')).toEqual({ headDiameter: '9.75 mm', headDepth: '5 mm' });
    expect(headValuesFor('M2', 'countersink')).toEqual({ headDiameter: '', headAngle: '90 deg' });
    expect(headValuesFor('M1.6', 'counterbore')).toEqual({ headDiameter: '', headDepth: '' });
    expect(headValuesFor('M5', 'simple')).toBeUndefined();
    expect(headValuesFor(CUSTOM_SIZE, 'counterbore')).toBeUndefined();
  });

  it('gives the ISO 4762 socket head width of M3 to M12, and none for M2 or M2.5', () => {
    expect(socketHeadWidthOf('M3')).toBe(5.5);
    expect(socketHeadWidthOf('M5')).toBe(8.5);
    expect(socketHeadWidthOf('M12')).toBe(18);
    expect(socketHeadWidthOf('M2')).toBeUndefined();
    expect(socketHeadWidthOf('M2.5')).toBeUndefined();
  });

  it('names its source, which is one reference, and lists the sizes it covers', () => {
    expect(Object.keys(SCREW_HEADS)).toEqual(['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12']);
    expect(SCREW_HEAD_SOURCE).toMatch(/Roymech/);
    expect(SCREW_HEAD_SOURCE).toMatch(/cap_screws\.htm/);
    expect(SCREW_HEAD_SOURCE).not.toMatch(/FreeCAD/);
  });

  it('reads a stored head as by hand only when it differs from the screw size table', () => {
    const base: HoleFeature = { id: 'h1', name: 'H', kind: 'hole', suppressed: false, target: 'b', sketchId: 's', points: ['p'], diameter: { expr: '5.5 mm' }, depth: { kind: 'through' } };
    expect(draftFromHole({ ...base, head: { kind: 'countersink', diameter: { expr: '11.2 mm' }, angleDeg: { expr: '90 deg' } } }).headByHand).toBe(false);
    expect(draftFromHole({ ...base, head: { kind: 'countersink', diameter: { expr: '12 mm' }, angleDeg: { expr: '90 deg' } } }).headByHand).toBe(true);
    // A counterbore is by hand when it differs from its table row: 9.75 mm by 5 mm for M5.
    const cb = (d: string, depth: string) => ({ ...base, diameter: { expr: '5.5 mm' }, head: { kind: 'counterbore' as const, diameter: { expr: d }, depth: { expr: depth } } });
    expect(draftFromHole(cb('9.75 mm', '5 mm')).headByHand).toBe(false);
    expect(draftFromHole(cb('9.5 mm', '5 mm')).headByHand).toBe(true);
    expect(draftFromHole(base).headByHand).toBe(false);
  });
});

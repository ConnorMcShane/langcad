// P8-00 validation: each new step kind and each sketch addition accepts its valid example and rejects a bad shape, in plain words.
import { describe, expect, it } from 'vitest';
import { addFeature } from '../src/edit/commands';
import { EditError } from '../src/core/diagnostics';
import { KIND_LABELS, NEW_KINDS, NEW_KIND_SPECS, isNewKind, kindProblems } from '../src/schema/kinds';
import { migrateDocument, SchemaError } from '../src/schema/migrate';
import type { ExtraSketchEntity, Feature, SketchFeature } from '../src/schema/types';
import { sampleDocument } from '../src/testing/fixtures';
import { edgeRef, p8Example, p8StepFeatures } from './p8-00-fixture';
import { faceRef } from './p7-00-fixture';

/** The problems of a broken copy of a valid example. Each problem is one sentence. */
function problemsOf(id: string, change: (f: Feature) => object): string[] {
  const base = p8Example(id);
  return kindProblems({ ...base, ...change(base) });
}

describe('P8-00 registry', () => {
  it('every P8-00 step kind is registered once, with its label, and a valid example', () => {
    const kinds = ['move', 'rotate', 'scale', 'rib', 'draft', 'thicken', 'surface'];
    for (const k of kinds) {
      expect(isNewKind(k), k).toBe(true);
      expect(NEW_KIND_SPECS[k as keyof typeof NEW_KIND_SPECS].label).toBe(KIND_LABELS[k as keyof typeof KIND_LABELS]);
    }
    expect(KIND_LABELS).toMatchObject({ move: 'Move', rotate: 'Rotate', scale: 'Scale', rib: 'Rib', draft: 'Draft', thicken: 'Thicken', surface: 'Surface' });
    expect([...NEW_KINDS].filter((k) => kinds.includes(k)).sort()).toEqual([...kinds].sort());
    for (const f of p8StepFeatures()) expect(kindProblems(f), f.id).toEqual([]);
  });

  it('a P8-00 sketch with its entities and import source is valid', () => {
    expect(kindProblems(p8Example('p8s'))).toEqual([]);
  });
});

describe('P8-00 validation: move, rotate and scale', () => {
  it('a move names its body, has an offset in X, Y and Z, and says whether it copies', () => {
    expect(problemsOf('p1', () => ({ target: '' }))).toEqual(['The body to move is not named.']);
    expect(problemsOf('p1', () => ({ copy: 'yes' }))).toEqual(['Copy must be yes or no.']);
    expect(problemsOf('p1', () => ({ offset: undefined }))).toEqual(['The move needs an offset along X, Y and Z.']);
    expect(problemsOf('p1', () => ({ offset: { x: { expr: '5' }, y: { expr: '0 mm' }, z: { expr: '0 mm' } } }))).toEqual(['The offset along X needs a unit, such as 10 mm.']);
    expect(problemsOf('p1', () => ({ offset: { x: { expr: '0 mm' }, y: { expr: '2 deg' }, z: { expr: '0 mm' } } }))).toEqual([
      'The offset along Y must be a length, such as 10 mm, not an angle.',
    ]);
  });

  it('a rotation takes an origin axis, an edge, a cylinder or a sketch line, and an angle', () => {
    expect(problemsOf('p2', () => ({ axis: { kind: 'helix' } }))).toEqual(['The rotation axis must be an origin axis, an edge, a cylinder or a sketch line.']);
    expect(problemsOf('p2', () => ({ axis: { kind: 'sketchLine' } }))).toEqual(['The rotation axis: its sketch is not named.']);
    expect(kindProblems({ ...p8Example('p2'), axis: { kind: 'sketchLine', sketchId: 'f1', lineId: 'f1/l1' } })).toEqual([]);
    expect(problemsOf('p2', () => ({ axis: { kind: 'edge', edge: { featureId: 'f2' } } }))).toEqual([
      'The rotation axis: its edge: its provenance name is missing.',
    ]);
    expect(problemsOf('p2', () => ({ angle: { expr: '5 mm' } }))).toEqual(['The angle must be an angle, such as 30 deg, not a length.']);
    expect(problemsOf('p2', () => ({ angle: { expr: '30' } }))).toEqual(['The angle needs a unit, such as 30 deg.']);
    expect(kindProblems({ ...p8Example('p2'), axis: { kind: 'edge', edge: edgeRef('f2', 'f2/edge:e1') } })).toEqual([]);
  });

  it('a scale factor is a plain number above zero', () => {
    expect(problemsOf('p3', () => ({ factor: { expr: '2 mm' } }))).toEqual(['The scale factor must be a plain number, such as 3, not a length.']);
    expect(problemsOf('p3', () => ({ factor: { expr: '0' } }))).toEqual(['The scale factor must be greater than zero.']);
    expect(problemsOf('p3', () => ({ factor: { expr: '-1' } }))).toEqual(['The scale factor must be greater than zero.']);
  });
});

describe('P8-00 validation: rib, draft, thicken and surface', () => {
  it('a rib names its body, sketch and curves, and sizes its thickness and depth', () => {
    expect(problemsOf('p4', () => ({ curves: [] }))).toEqual(['The rib curves needs at least one entry.']);
    expect(problemsOf('p4', () => ({ sketchId: '' }))).toEqual(['The sketch of the rib is not named.']);
    expect(problemsOf('p4', () => ({ curves: ['e1', 'e1'] }))).toEqual(['The rib curves lists the same entry twice.']);
    expect(problemsOf('p4', () => ({ thickness: { expr: '0 mm' } }))).toEqual(['The thickness must be greater than zero.']);
    expect(problemsOf('p4', () => ({ placement: 'left' }))).toEqual(["The side of the curve must be 'centred', 'oneSide' or 'otherSide'."]);
    expect(problemsOf('p4', () => ({ depth: { expr: '3 deg' } }))).toEqual(['The depth must be a length, such as 10 mm, not an angle.']);
    expect(problemsOf('p4', () => ({ flip: 'yes' }))).toEqual(['Flip must be yes or no.']);
  });

  it('a draft takes face references only, a pull axis, a neutral plane and an angle', () => {
    expect(problemsOf('p5', () => ({ faces: [] }))).toEqual(['The faces to draft needs at least one entry.']);
    expect(problemsOf('p5', () => ({ faces: [edgeRef('f2', 'f2/edge:e1')] }))).toEqual(['The faces to draft must hold only faces, and entry 1 is not a face.']);
    expect(problemsOf('p5', () => ({ pull: { kind: 'originAxis', axis: 'W' } }))).toEqual(['The pull direction must be the X, Y or Z axis.']);
    expect(problemsOf('p5', () => ({ neutral: { kind: 'sketchy' } }))).toEqual(['The neutral plane must be an origin plane, a reference plane or a face.']);
    expect(problemsOf('p5', () => ({ angle: { expr: '3 mm' } }))).toEqual(['The draft angle must be an angle, such as 30 deg, not a length.']);
    expect(problemsOf('p5', () => ({ faces: [faceRef('f2', 'f2/lat:e2')] }))).toEqual([]);
  });

  it('a thicken takes faces, a thickness above zero and a direction', () => {
    expect(problemsOf('p6', () => ({ faces: [] }))).toEqual(['The faces to thicken needs at least one entry.']);
    expect(problemsOf('p6', () => ({ thickness: { expr: '-1 mm' } }))).toEqual(['The thickness must be greater than zero.']);
    expect(problemsOf('p6', () => ({ direction: 'sideways' }))).toEqual(["The direction must be 'outward' or 'inward'."]);
  });

  it('a surface names its sketch and curves, and sizes its depth', () => {
    expect(problemsOf('p7', () => ({ curves: [] }))).toEqual(['The surface curves needs at least one entry.']);
    expect(problemsOf('p7', () => ({ sketchId: '' }))).toEqual(['The sketch of the surface is not named.']);
    expect(problemsOf('p7', () => ({ depth: { expr: '0 mm' } }))).toEqual(['The depth must be greater than zero.']);
  });
});

describe('P8-00 validation: sketch entities and the DXF or SVG source', () => {
  const sketchWith = (change: (s: SketchFeature) => Partial<SketchFeature>) => kindProblems({ ...p8Example('p8s'), ...change(p8Example('p8s') as SketchFeature) });

  it('an ellipse has a centre, two radii above zero (the minor at most the major) and a rotation', () => {
    const ellipse = (e: object) => sketchWith((s) => ({ extraEntities: [{ ...s.extraEntities![0]!, ...e } as ExtraSketchEntity] }));
    expect(ellipse({ majorRadius: 0 })).toContain('The major radius of the ellipse must be greater than zero.');
    expect(ellipse({ minorRadius: -1 })).toEqual(['The minor radius of the ellipse must be greater than zero.']);
    expect(ellipse({ minorRadius: 30 })).toEqual(['The minor radius of the ellipse cannot be larger than the major radius.']);
    expect(ellipse({ rotation: Number.NaN })).toEqual(['The rotation of the ellipse must be a number of radians.']);
    expect(ellipse({ center: '' })).toEqual(['The centre of the ellipse is not named.']);
  });

  it('a text is one line of up to 200 characters, with a height above zero and a font', () => {
    const text = (t: object) => sketchWith((s) => ({ extraEntities: [{ ...s.extraEntities![1]!, ...t } as ExtraSketchEntity] }));
    expect(text({ value: '   ' })).toEqual(['The text is empty.']);
    expect(text({ value: 'a\nb' })).toEqual(['The text must be one line.']);
    expect(text({ value: 'x'.repeat(201) })).toEqual(['The text is longer than 200 characters.']);
    expect(text({ height: 0 })).toEqual(['The text height must be greater than zero.']);
    expect(text({ font: '' })).toEqual(['The font name is not given.']);
    expect(text({ anchor: '' })).toEqual(['The anchor point of the text is not named.']);
  });

  it('a copied edge refers to an edge of the body, by provenance name, with two named points', () => {
    const copy = (c: object) => sketchWith((s) => ({ extraEntities: [{ ...s.extraEntities![2]!, ...c } as ExtraSketchEntity] }));
    expect(copy({ source: faceRef('f2', 'f2/lat:e1') })).toEqual(['The copied edge must be an edge of the body.']);
    expect(copy({ source: { featureId: 'f2' } })).toEqual(['The copied edge: its provenance name is missing.']);
    expect(copy({ end: '' })).toEqual(['The end point of the copied edge is not named.']);
  });

  it('a spline keeps at least two control points, all different', () => {
    expect(sketchWith((s) => ({ entities: [...s.entities.filter((e) => e.kind !== 'spline'), { id: 'spl', kind: 'spline', controlPoints: ['sp1'] }] }))).toEqual([
      'The spline control points needs at least 2 entries.',
    ]);
  });

  it('a DXF or SVG import is a name, not a path, in DXF or SVG, with a valid hash, size and storage', () => {
    const base = (p8Example('p8s') as SketchFeature).importedFrom!;
    const withSource = (c: Record<string, unknown>) => sketchWith(() => ({ importedFrom: { ...base, ...c } as never }));
    expect(withSource({ format: 'step' })).toEqual(["The file format must be 'dxf' or 'svg'."]);
    expect(withSource({ fileName: 'parts/plate.dxf' })).toEqual(['The file name must be a name, not a path.']);
    expect(withSource({ sha256: 'xyz' })).toEqual(['The file has no valid SHA-256 content hash.']);
    expect(withSource({ bytes: 1.5 })).toEqual(['The file size in bytes is not valid.']);
    expect(withSource({ storage: 'inline' })).toEqual(["Where the file is kept must be 'blob'."]);
    expect(sketchWith(() => ({}))).toEqual([]);
  });
});

describe('P8-00 validation: the load and edit paths refuse a bad shape', () => {
  it('a bad P8-00 step in a file is refused on load, with the problem in words', () => {
    const doc = JSON.parse(JSON.stringify({ ...sampleDocument(), features: [...sampleDocument().features, { ...p8Example('p3'), factor: { expr: '0' } }] }));
    expect(() => migrateDocument(doc)).toThrow(SchemaError);
    expect(() => migrateDocument(doc)).toThrow(/The scale factor must be greater than zero\./);
  });

  it('a slider step that is not above zero is refused on load', () => {
    const base = sampleDocument();
    const doc = { ...base, parameters: [...base.parameters, { id: 'ps', name: 'slider', kind: 'length', expr: '5 mm', step: 0, scope: { kind: 'global' } }] };
    expect(() => migrateDocument(JSON.parse(JSON.stringify(doc)))).toThrow(/the slider step must be a number above zero/);
  });

  it('a bad P8-00 feature is refused by an edit, and the document does not change', () => {
    const base = sampleDocument();
    expect(() => addFeature(base, { ...p8Example('p1'), target: '' } as Feature)).toThrow(EditError);
    expect(() => addFeature(base, { ...p8Example('p1'), target: '' } as Feature)).toThrow(/The body to move is not named\./);
    expect(base.features.length).toBe(sampleDocument().features.length);
  });
});

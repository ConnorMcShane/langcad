// Changing the plane of a sketch (P3-07b): origin plane or face, refused when the face's body comes after the sketch.
// Pure edit commands, no kernel: the graph and the order rule are what is under test.

import { describe, expect, it } from 'vitest';
import { setSketchPlane } from '../src/edit/commands';
import { EditError } from '../src/core/diagnostics';
import type { ExtrudeFeature, Feature, ModelDocument, PlaneRef, SketchFeature } from '../src/schema/types';
import { sampleDocument } from '../src/testing/fixtures';

function sketch(id: string, plane: PlaneRef): SketchFeature {
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane, entities: [], constraints: [] };
}

function extrude(id: string, sketchId: string): ExtrudeFeature {
  return {
    id,
    name: `Extrude ${id}`,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer: [], holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { kind: 'literal', value: 10, dim: 'length' } },
    operation: 'newBody',
  } as unknown as ExtrudeFeature;
}

function docWith(features: Feature[]): ModelDocument {
  return { ...sampleDocument(), features } as ModelDocument;
}

const faceOf = (target: string): PlaneRef => ({
  kind: 'face',
  target,
  face: { kind: 'face', key: 'F/1' } as never,
});

describe('setSketchPlane', () => {
  it('moves a sketch from an origin plane to a face of an earlier body, keeping its entities and name', () => {
    const doc = docWith([sketch('s1', { kind: 'origin', plane: 'XY' }), extrude('b1', 's1'), sketch('s2', { kind: 'origin', plane: 'XZ' })]);
    const next = setSketchPlane(doc, 's2', faceOf('b1'));
    const s2 = next.features.find((f) => f.id === 's2') as SketchFeature;
    expect(s2.plane).toEqual(faceOf('b1'));
    expect(s2.name).toBe('Sketch s2');
    expect(next.features.map((f) => f.id)).toEqual(['s1', 'b1', 's2']);
  });

  it('moves a sketch from a face back to an origin plane', () => {
    const doc = docWith([sketch('s1', { kind: 'origin', plane: 'XY' }), extrude('b1', 's1'), sketch('s2', faceOf('b1'))]);
    const next = setSketchPlane(doc, 's2', { kind: 'origin', plane: 'XZ' });
    expect((next.features.find((f) => f.id === 's2') as SketchFeature).plane).toEqual({ kind: 'origin', plane: 'XZ' });
  });

  it('refuses a face whose body comes after the sketch, and changes nothing', () => {
    const doc = docWith([sketch('s1', { kind: 'origin', plane: 'XY' }), sketch('s2', { kind: 'origin', plane: 'XZ' }), extrude('b1', 's1')]);
    let code: string | undefined;
    try {
      setSketchPlane(doc, 's2', faceOf('b1'));
    } catch (e) {
      code = (e as EditError).code;
    }
    expect(code).toBe('BEFORE_DEPENDENCY');
    expect(doc.features.find((f) => f.id === 's2')).toEqual(sketch('s2', { kind: 'origin', plane: 'XZ' }));
  });

  it('refuses a face of a body that is not in the document', () => {
    const doc = docWith([sketch('s1', { kind: 'origin', plane: 'XY' })]);
    expect(() => setSketchPlane(doc, 's1', faceOf('nope'))).toThrow(/not in the document/);
  });

  it('refuses a feature that is not a sketch', () => {
    const doc = docWith([sketch('s1', { kind: 'origin', plane: 'XY' }), extrude('b1', 's1')]);
    expect(() => setSketchPlane(doc, 'b1', { kind: 'origin', plane: 'XZ' })).toThrow(/not a sketch/);
    expect(() => setSketchPlane(doc, 'missing', { kind: 'origin', plane: 'XZ' })).toThrow(/not a sketch/);
  });

  it('is pure: the input document is not changed', () => {
    const doc = docWith([sketch('s1', { kind: 'origin', plane: 'XY' })]);
    const before = JSON.stringify(doc);
    setSketchPlane(doc, 's1', { kind: 'origin', plane: 'YZ' });
    expect(JSON.stringify(doc)).toBe(before);
  });
});

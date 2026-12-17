// A blocked feature names what holds it back, and the causes are data the tree can select.
import { describe, expect, it } from 'vitest';
import { addFeature, emptyDocument, type ModelDocument, type SketchFeature } from '@cad/document';
import { blockingCauses, featureStatus } from './feature-model';

function docWithSketch(): ModelDocument {
  const sketch: SketchFeature = { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities: [], constraints: [] } as SketchFeature;
  const doc = { ...emptyDocument('d', 'Part'), parameters: [{ id: 'gap', name: 'gap', kind: 'length', expr: '20 mm', scope: { kind: 'global' } }] } as ModelDocument;
  return addFeature(doc, sketch);
}

describe('blocked features name their causes', () => {
  it('the detail says which feature is the cause, and the causes are listed with their feature ids', () => {
    const doc = docWithSketch();
    const feature = doc.features[0]!;
    const status = featureStatus(doc, feature, { state: 'blocked', because: ['f:s1'] } as never);
    expect(status.label).toBe('Blocked by Sketch 1');
    expect(status.detail).toBe('Caused by Sketch 1. This feature cannot build until it is fixed.');
    expect(status.causes).toEqual([{ node: 'f:s1', name: 'Sketch 1', featureId: 's1' }]);
  });

  it('a parameter cause is named, but has no feature to select', () => {
    const doc = docWithSketch();
    const status = featureStatus(doc, doc.features[0]!, { state: 'blocked', because: ['p:gap'] } as never);
    expect(status.causes).toEqual([{ node: 'p:gap', name: 'gap', featureId: null }]);
    expect(status.detail).toBe('Caused by gap. This feature cannot build until it is fixed.');
  });

  it('two causes are named once each, in order, and the plural is used', () => {
    const doc = docWithSketch();
    const causes = blockingCauses(doc, ['f:s1', 'p:gap', 'f:s1']);
    expect(causes.map((c) => c.node)).toEqual(['f:s1', 'p:gap']);
    const status = featureStatus(doc, doc.features[0]!, { state: 'blocked', because: ['f:s1', 'p:gap'] } as never);
    expect(status.detail).toBe('Caused by Sketch 1, gap. This feature cannot build until they are fixed.');
  });

  it('other statuses carry no causes', () => {
    const doc = docWithSketch();
    expect(featureStatus(doc, doc.features[0]!, { state: 'ok' } as never).causes).toBeUndefined();
  });
});

// P4: a copied edge in the editor. The copied edge is stored in extraEntities (ADR-015), shown among the sketch's entities, and
// written back to extraEntities with its points kept in the sketch's own entities.
import { describe, expect, it } from 'vitest';
import type { ExtraSketchEntity, TopoRef } from '@cad/document';
import { editorEntitiesOf, storedPartsOf } from './sketch-parts';
import type { SketchEntity } from '../sketch/model/types';

const ref = { featureId: 'f1', type: 'edge', key: 'k', fingerprint: { type: 'edge', geom: 'line', centroid: [0, 0, 0] }, cardinality: 'one' } as unknown as TopoRef;
const copied = { id: 'ce1', kind: 'projectedEdge', source: ref, start: 'p1', end: 'p2' } as ExtraSketchEntity;
const ellipse = { id: 'el1', kind: 'ellipse', center: 'p3', majorRadius: 5, minorRadius: 3, rotation: 0 } as ExtraSketchEntity;
const text = { id: 't1', kind: 'text', anchor: 'p4', value: 'hi', height: 3, font: 'Sans', rotation: 0 } as unknown as ExtraSketchEntity;

describe('copied edges in the sketch parts', () => {
  it('shows a stored copied edge among the editor entities, after the own entities, in stored order', () => {
    const shown = editorEntitiesOf({ entities: [{ id: 'p1', kind: 'point', x: 0, y: 0 }], extraEntities: [text, copied, ellipse] });
    // Text is editor-owned and shown in its stored place, so it comes first here.
    expect(shown.map((e) => e.id)).toEqual(['p1', 't1', 'ce1', 'el1']);
  });

  it('writes a copied edge back to extraEntities, and keeps text the editor still shows', () => {
    const model: SketchEntity[] = [{ id: 'p1', kind: 'point', x: 0, y: 0 }, { id: 'p2', kind: 'point', x: 1, y: 0 }, copied as unknown as SketchEntity, text as unknown as SketchEntity];
    const parts = storedPartsOf({ entities: model }, [text]);
    expect(parts.entities.map((e) => e.id)).toEqual(['p1', 'p2']);
    expect(parts.extraEntities?.map((e) => e.id)).toEqual(['ce1', 't1']);
  });

  it('keeps the stored form with no extraEntities key when a sketch has no copied edges', () => {
    const parts = storedPartsOf({ entities: [{ id: 'p1', kind: 'point', x: 0, y: 0 }] }, undefined);
    expect('extraEntities' in parts).toBe(false);
  });
});

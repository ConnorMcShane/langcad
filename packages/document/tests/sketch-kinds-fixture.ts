// Shared test data for the P8-00 contract: one well-formed example of each new step kind, and a sketch that holds the
// P8-00 sketch entities and a DXF import source. All of them are added to the sample part (sketches s1 and s4, bodies f2 and f5).
import type { Feature, ModelDocument, SketchFeature, TopoRef } from '../src/schema/types';
import { sampleDocument } from '../src/testing/fixtures';
import { SHA, faceRef } from './step-kinds-fixture';

export function edgeRef(featureId: string, key: string): TopoRef {
  return { featureId, type: 'edge', key, fingerprint: { type: 'edge', geom: 'line', length: 40, centroid: [20, 0, 0] }, cardinality: 'one' };
}

/** One well-formed feature of each P8-00 step kind, valid against the sample part. */
export function p8StepFeatures(): Feature[] {
  return [
    { id: 'p1', name: 'Move 1', kind: 'move', suppressed: false, target: 'f2', offset: { x: { expr: '5 mm' }, y: { expr: '0 mm' }, z: { expr: '-2 mm' } }, copy: false },
    { id: 'p2', name: 'Rotate 1', kind: 'rotate', suppressed: false, target: 'f5', axis: { kind: 'originAxis', axis: 'Z' }, angle: { expr: '90 deg' }, copy: true },
    { id: 'p3', name: 'Scale 1', kind: 'scale', suppressed: false, target: 'f2', factor: { expr: '1.5' }, copy: false },
    {
      id: 'p4',
      name: 'Rib 1',
      kind: 'rib',
      suppressed: false,
      target: 'f2',
      sketchId: 's1',
      curves: ['e1', 'e2'],
      thickness: { expr: '2 mm' },
      placement: 'centred',
      depth: { expr: '10 mm' },
      flip: false,
    },
    {
      id: 'p5',
      name: 'Draft 1',
      kind: 'draft',
      suppressed: false,
      target: 'f2',
      faces: [faceRef('f2', 'f2/lat:e1')],
      pull: { kind: 'originAxis', axis: 'Z' },
      neutral: { kind: 'origin', plane: 'XY' },
      angle: { expr: '3 deg' },
    },
    {
      id: 'p6',
      name: 'Thicken 1',
      kind: 'thicken',
      suppressed: false,
      target: 'f2',
      faces: [faceRef('f2', 'f2/top')],
      thickness: { expr: '1 mm' },
      direction: 'outward',
    },
    { id: 'p7', name: 'Surface 1', kind: 'surface', suppressed: false, sketchId: 's4', curves: ['q1', 'q2', 'q3', 'q4'], depth: { expr: '5 mm' }, flip: false },
  ];
}

/** A sketch on the XY plane holding one of each P8-00 sketch entity, and the DXF file it was imported from. */
export function p8Sketch(): SketchFeature {
  return {
    id: 'p8s',
    name: 'P8 sketch',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities: [
      { id: 'cp', kind: 'point', x: 0, y: 0 },
      { id: 'tp', kind: 'point', x: 5, y: 5 },
      { id: 'ep1', kind: 'point', x: 10, y: 0 },
      { id: 'ep2', kind: 'point', x: 10, y: 10 },
      { id: 'sp1', kind: 'point', x: 20, y: 0 },
      { id: 'sp2', kind: 'point', x: 30, y: 5 },
      { id: 'sp3', kind: 'point', x: 40, y: 0 },
      { id: 'spl', kind: 'spline', controlPoints: ['sp1', 'sp2', 'sp3'] },
    ],
    constraints: [],
    extraEntities: [
      { id: 'el1', kind: 'ellipse', center: 'cp', majorRadius: 20, minorRadius: 10, rotation: 0.5 },
      { id: 'tx1', kind: 'text', anchor: 'tp', value: 'Hello', height: 5, font: 'Sans', rotation: 0 },
      { id: 'pe1', kind: 'projectedEdge', source: edgeRef('f2', 'f2/edge:e1'), start: 'ep1', end: 'ep2' },
    ],
    importedFrom: { fileName: 'plate.dxf', format: 'dxf', units: 'mm', sha256: SHA, bytes: 1200, storage: 'blob' },
  };
}

/** The sample part with every P8-00 step kind and the P8-00 sketch after it. */
export function p8Document(): ModelDocument {
  const base = sampleDocument();
  return { ...base, features: [...base.features, ...p8StepFeatures(), p8Sketch()] };
}

export function p8Example(id: string): Feature {
  const f = [...p8StepFeatures(), p8Sketch()].find((x) => x.id === id);
  if (!f) throw new Error(`no P8 example ${id}`);
  return f;
}

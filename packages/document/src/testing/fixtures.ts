// Sample documents for tests. Two independent bodies:
//   body f2: rectangle s1 (width x height), extruded by depth, filleted on two edges (f3)
//   body f5: rectangle s4 (30 x 15), extruded by depth2, chamfered on one edge (f6)
// Dependency structure: changing `chamfer` touches only f6. Changing `depth2` touches f5 and f6.
// Changing `depth` touches f2 and f3, and f3 also reads fillet_radius, which reads depth.

import { DOCUMENT_FORMAT, SCHEMA_VERSION, type Feature, type ModelDocument, type Parameter, type SketchEntity, type TopoRef } from '../schema/types';
import { edgeKeyFromFaces } from '../provenance/provenance';

const global = { kind: 'global' } as const;

function param(id: string, name: string, expr: string, kind: Parameter['kind'] = 'length'): Parameter {
  return { id, name, kind, expr, scope: global };
}

export function edgeRef(featureId: string, faceA: string, faceB: string, centroid: [number, number, number], length: number): TopoRef {
  return {
    featureId,
    type: 'edge',
    key: edgeKeyFromFaces(faceA, faceB),
    fingerprint: { type: 'edge', geom: 'line', length, centroid },
    cardinality: 'one',
  };
}

/** Rectangle sketch. Line ids are `<linePrefix>1..4`, so s1 gives e1..e4 and s4 gives q1..q4. */
function rectangleSketch(id: string, linePrefix: string, width: string, height: string): Feature {
  const pts = [0, 1, 2, 3].map((i) => `${linePrefix}p${i + 1}`);
  const lines = [0, 1, 2, 3].map((i) => `${linePrefix}${i + 1}`);
  const entities: SketchEntity[] = [
    { id: pts[0]!, kind: 'point', x: 0, y: 0 },
    { id: pts[1]!, kind: 'point', x: 40, y: 0 },
    { id: pts[2]!, kind: 'point', x: 40, y: 20 },
    { id: pts[3]!, kind: 'point', x: 0, y: 20 },
    { id: lines[0]!, kind: 'line', start: pts[0]!, end: pts[1]! },
    { id: lines[1]!, kind: 'line', start: pts[1]!, end: pts[2]! },
    { id: lines[2]!, kind: 'line', start: pts[2]!, end: pts[3]! },
    { id: lines[3]!, kind: 'line', start: pts[3]!, end: pts[0]! },
  ];
  return {
    id,
    name: `Sketch ${id}`,
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'origin', plane: 'XY' },
    entities,
    constraints: [
      // The rectangle is fully determined: a fixed corner, horizontal and vertical sides, and the
      // two dimensions. Without the orientation constraints the solver may skew it.
      { id: `${linePrefix}c0`, enabled: true, constraint: { kind: 'fixed', point: { entity: pts[0]!, point: 'self' } } },
      { id: `${linePrefix}c5`, enabled: true, constraint: { kind: 'horizontal', line: lines[0]! } },
      { id: `${linePrefix}c6`, enabled: true, constraint: { kind: 'horizontal', line: lines[2]! } },
      { id: `${linePrefix}c7`, enabled: true, constraint: { kind: 'vertical', line: lines[1]! } },
      { id: `${linePrefix}c8`, enabled: true, constraint: { kind: 'vertical', line: lines[3]! } },
      {
        id: `${linePrefix}c1`,
        enabled: true,
        constraint: { kind: 'horizontalDistance', a: { entity: pts[0]!, point: 'self' }, b: { entity: pts[1]!, point: 'self' }, value: { expr: width } },
      },
      {
        id: `${linePrefix}c2`,
        enabled: true,
        constraint: { kind: 'verticalDistance', a: { entity: pts[1]!, point: 'self' }, b: { entity: pts[2]!, point: 'self' }, value: { expr: height } },
      },
    ],
  };
}

function rectProfile(sketchId: string, prefix: string) {
  return { sketchId, outer: [1, 2, 3, 4].map((i) => `${prefix}${i}`), holes: [] };
}

export function sampleDocument(extra: { fillet?: boolean; chamfer?: boolean } = {}): ModelDocument {
  const withFillet = extra.fillet ?? true;
  const withChamfer = extra.chamfer ?? true;
  const features: Feature[] = [
    rectangleSketch('s1', 'e', 'width', 'height'),
    {
      id: 'f2',
      name: 'Extrude 1',
      kind: 'extrude',
      suppressed: false,
      profiles: [rectProfile('s1', 'e')],
      direction: { kind: 'oneSide', flip: false },
      extent: { kind: 'blind', distance: { expr: 'depth' } },
      operation: 'newBody',
    },
  ];
  if (withFillet) {
    features.push({
      id: 'f3',
      name: 'Fillet 1',
      kind: 'fillet',
      suppressed: false,
      target: 'f2',
      edges: [edgeRef('f2', 'f2/cap:top', 'f2/lat:e1', [20, 0, 10], 40), edgeRef('f2', 'f2/cap:top', 'f2/lat:e2', [40, 10, 10], 20)],
      radius: { expr: 'fillet_radius' },
    });
  }
  features.push(rectangleSketch('s4', 'q', '30 mm', '15 mm'));
  features.push({
    id: 'f5',
    name: 'Extrude 2',
    kind: 'extrude',
    suppressed: false,
    profiles: [rectProfile('s4', 'q')],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: 'depth2' } },
    operation: 'newBody',
  });
  if (withChamfer) {
    features.push({
      id: 'f6',
      name: 'Chamfer 1',
      kind: 'chamfer',
      suppressed: false,
      target: 'f5',
      edges: [edgeRef('f5', 'f5/cap:top', 'f5/lat:q1', [15, 0, 12], 30)],
      distance: { expr: 'chamfer' },
    });
  }

  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    id: 'doc-sample',
    name: 'Sample',
    displayLengthUnit: 'mm',
    parameters: [
      param('pW', 'width', '40 mm'),
      param('pH', 'height', '20 mm'),
      param('pD', 'depth', '10 mm'),
      param('pD2', 'depth2', '12 mm'),
      param('pC', 'chamfer', '1.5 mm'),
      param('pFR', 'fillet_radius', 'min(height, depth) / 5'),
    ],
    features,
    rollbackFeatureId: null,
    bodies: [
      { id: 'f2', name: 'Body A', visible: true },
      { id: 'f5', name: 'Body B', visible: true },
    ],
    configurations: [
      { id: 'default', name: 'Default', parameterOverrides: {}, suppressionOverrides: {} },
      { id: 'thin', name: 'Thin', parameterOverrides: { pD: '4 mm' }, suppressionOverrides: {} },
    ],
    activeConfigurationId: 'default',
    components: [],
  };
}

/** Replaces one feature by id. Returns a new document. */
export function replaceFeature(doc: ModelDocument, id: string, fn: (f: Feature) => Feature): ModelDocument {
  return { ...doc, features: doc.features.map((f) => (f.id === id ? fn(f) : f)) };
}

/** Replaces the expression of a parameter by name. Returns a new document. */
export function setParamExpr(doc: ModelDocument, name: string, expr: string): ModelDocument {
  return { ...doc, parameters: doc.parameters.map((p) => (p.name === name ? { ...p, expr } : p)) };
}

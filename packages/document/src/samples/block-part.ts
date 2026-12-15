// Sample part and the empty document. Both are built with the document's own edit commands, so a sample is
// an ordinary document: it regenerates, undoes and saves like one the user made.
//
// Block with hole and fillet, all in mm:
//   depth        parameter, 20 mm. Drives the block's height and the hole's start plane.
//   width        parameter, 40 mm. Drives the width dimension of the block's rectangle sketch (a solver dimension).
//   fillet_radius parameter, 2 mm.
//   s1 / f1      a 40 x 20 rectangle, extruded by depth to make the body f1. The rectangle is fully constrained:
//                its corner is fixed, its sides are horizontal and vertical, the width is driven by `width`, and
//                its height is 20 mm.
//   r1           a reference plane offset from the XY plane by depth: the block's top face.
//   s2 / f2      a 5 mm radius circle at (20, 10) on r1, cut through all of f1 (the hole).
//   f3           a 2 mm fillet on the top front edge, f1/cap:top & f1/lat:e1.
//
// The hole sketch has no constraints, so it is solved trivially: its geometry is the geometry as stored.

import { addFeature, addParameter, setParameterExpr } from '../edit/commands';
import { DOCUMENT_FORMAT, SCHEMA_VERSION, type Feature, type ModelDocument, type Parameter, type SketchConstraint, type SketchEntity, type TopoRef } from '../schema/types';
import { EditError } from '../core/diagnostics';
import { edgeKeyFromFaces } from '../provenance/provenance';

const GLOBAL = { kind: 'global' } as const;

/** The parameter names of the sample. The UI and tests look parameters up by name. */
export const SAMPLE_PARAMETERS = { depth: 'depth', width: 'width', filletRadius: 'fillet_radius' } as const;

/** An empty document: no parameters, no features, no bodies. The start state of the app. */
export function emptyDocument(id = 'doc-untitled', name = 'Untitled part'): ModelDocument {
  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    displayLengthUnit: 'mm',
    parameters: [],
    features: [],
    rollbackFeatureId: null,
    bodies: [],
    configurations: [{ id: 'default', name: 'Default', parameterOverrides: {}, suppressionOverrides: {} }],
    activeConfigurationId: 'default',
    components: [],
  };
}

function param(id: string, name: string, expr: string): Parameter {
  return { id, name, kind: 'length', expr, scope: GLOBAL };
}

/**
 * The block's rectangle: 40 x 20, lines e1..e4, points ep1..ep4. Constraints: ep1 fixed; e1 and e3 horizontal; e2 and e4
 * vertical; the width from ep1 to ep2 is the `width` parameter; the height from ep2 to ep3 is 20 mm.
 */
function rectangleSketch(id: string): Feature {
  const pts: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 20],
    [0, 20],
  ];
  const entities: SketchEntity[] = pts.map(([x, y], i) => ({ id: `ep${i + 1}`, kind: 'point', x, y }));
  for (let i = 0; i < 4; i++) {
    entities.push({ id: `e${i + 1}`, kind: 'line', start: `ep${i + 1}`, end: `ep${((i + 1) % 4) + 1}` });
  }
  const constraints: SketchConstraint[] = [
    { id: 'k_fix', enabled: true, constraint: { kind: 'fixed', point: { entity: 'ep1', point: 'self' } } },
    { id: 'k_h1', enabled: true, constraint: { kind: 'horizontal', line: 'e1' } },
    { id: 'k_v2', enabled: true, constraint: { kind: 'vertical', line: 'e2' } },
    { id: 'k_h3', enabled: true, constraint: { kind: 'horizontal', line: 'e3' } },
    { id: 'k_v4', enabled: true, constraint: { kind: 'vertical', line: 'e4' } },
    {
      id: 'k_width',
      enabled: true,
      constraint: { kind: 'horizontalDistance', a: { entity: 'ep1', point: 'self' }, b: { entity: 'ep2', point: 'self' }, value: { expr: SAMPLE_PARAMETERS.width } },
    },
    {
      id: 'k_height',
      enabled: true,
      constraint: { kind: 'verticalDistance', a: { entity: 'ep2', point: 'self' }, b: { entity: 'ep3', point: 'self' }, value: { expr: '20 mm' } },
    },
  ];
  return { id, name: 'Block profile', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities, constraints };
}

/** The hole's circle: centre point hc, circle hole. */
function holeSketch(id: string, plane: string): Feature {
  return {
    id,
    name: 'Hole profile',
    kind: 'sketch',
    suppressed: false,
    plane: { kind: 'referencePlane', featureId: plane },
    entities: [
      { id: 'hc', kind: 'point', x: 20, y: 10 },
      { id: 'hole', kind: 'circle', center: 'hc', radius: 5 },
    ],
    constraints: [],
  };
}

/**
 * The fillet's edge reference, as it stands for the sample block made at `depth` = 20 mm. The key is the one
 * the provenance layer gives the top front edge; the fingerprint is the edge's measured geometry at creation.
 */
function topFrontEdge(): TopoRef {
  const faceA = 'f1/cap:top';
  const faceB = 'f1/lat:e1';
  return {
    featureId: 'f1',
    type: 'edge',
    key: edgeKeyFromFaces(faceA, faceB),
    fingerprint: { type: 'edge', geom: 'line', length: 40, centroid: [20, 0, 20] },
    cardinality: 'one',
  };
}

/**
 * Adds the sample part to `doc` (normally empty), through the document's edit commands. Throws EditError when a
 * name or id is already in use, so applying it to a document that has the sample fails rather than duplicating it.
 */
export function blockWithHolePart(doc: ModelDocument): ModelDocument {
  let d = addParameter(doc, param('p_depth', SAMPLE_PARAMETERS.depth, '20 mm'));
  d = addParameter(d, param('p_width', SAMPLE_PARAMETERS.width, '40 mm'));
  d = addParameter(d, param('p_fillet', SAMPLE_PARAMETERS.filletRadius, '2 mm'));
  d = addFeature(d, rectangleSketch('s1'));
  d = addFeature(d, {
    id: 'f1',
    name: 'Block',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: 's1', outer: ['e1', 'e2', 'e3', 'e4'], holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: SAMPLE_PARAMETERS.depth } },
    operation: 'newBody',
  });
  d = addFeature(d, {
    id: 'r1',
    name: 'Top plane',
    kind: 'referencePlane',
    suppressed: false,
    spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: SAMPLE_PARAMETERS.depth } },
  });
  d = addFeature(d, holeSketch('s2', 'r1'));
  d = addFeature(d, {
    id: 'f2',
    name: 'Hole',
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId: 's2', outer: ['hole'], holes: [] }],
    direction: { kind: 'oneSide', flip: true },
    extent: { kind: 'throughAll' },
    operation: 'cut',
    target: 'f1',
  });
  d = addFeature(d, {
    id: 'f3',
    name: 'Fillet',
    kind: 'fillet',
    suppressed: false,
    target: 'f1',
    edges: [topFrontEdge()],
    radius: { expr: SAMPLE_PARAMETERS.filletRadius },
  });
  return { ...d, name: 'Block with hole', bodies: [{ id: 'f1', name: 'Block', visible: true }] };
}

/** Sets a sample parameter by name. A pure edit, for use with DocumentStore.apply. */
export function setSampleParameter(doc: ModelDocument, name: string, expr: string): ModelDocument {
  const p = doc.parameters.find((x) => x.name === name);
  if (!p) throw new EditError('NO_SUCH_PARAMETER', `no parameter named ${name}`);
  return setParameterExpr(doc, p.id, expr);
}

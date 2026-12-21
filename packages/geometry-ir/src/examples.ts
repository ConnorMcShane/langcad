import { GEOMETRY_IR_FORMAT, GEOMETRY_IR_VERSION, type CadGeometryProgram } from './types';

export function twoHolePlate(): CadGeometryProgram {
  return {
    format: GEOMETRY_IR_FORMAT, languageVersion: GEOMETRY_IR_VERSION, modelId: 'round-trip-plate',
    units: { length: 'mm', angle: 'rad', handedness: 'right', up: 'Z' },
    nodes: [
      { id: 'width', kind: 'parameter', name: 'Plate width', dimension: 'length', value: 60 },
      { id: 'radius', kind: 'parameter', name: 'Hole radius', dimension: 'length', value: 3 },
      { id: 'plate', kind: 'operation', op: 'solid.rectangular_prism', width: { kind: 'parameter', node: 'width' }, height: { kind: 'literal', value: 30, dimension: 'length' }, depth: { kind: 'literal', value: 8, dimension: 'length' } },
      { id: 'hole-a', kind: 'operation', op: 'solid.cylinder', radius: { kind: 'parameter', node: 'radius' }, height: { kind: 'literal', value: 8, dimension: 'length' } },
      { id: 'hole-a-at', kind: 'operation', op: 'geometry.translate', geometry: 'hole-a', offset: [{ kind: 'literal', value: 20, dimension: 'length' }, { kind: 'literal', value: 15, dimension: 'length' }, { kind: 'literal', value: 0, dimension: 'length' }] },
      { id: 'cut-a', kind: 'operation', op: 'solid.subtract', target: 'plate', tool: 'hole-a-at' },
      { id: 'hole-b', kind: 'operation', op: 'solid.cylinder', radius: { kind: 'parameter', node: 'radius' }, height: { kind: 'literal', value: 8, dimension: 'length' } },
      { id: 'hole-b-at', kind: 'operation', op: 'geometry.translate', geometry: 'hole-b', offset: [{ kind: 'literal', value: 40, dimension: 'length' }, { kind: 'literal', value: 15, dimension: 'length' }, { kind: 'literal', value: 0, dimension: 'length' }] },
      { id: 'cut-b', kind: 'operation', op: 'solid.subtract', target: 'cut-a', tool: 'hole-b-at' },
    ], outputs: [{ id: 'main-body', node: 'cut-b', role: 'solid' }],
  };
}

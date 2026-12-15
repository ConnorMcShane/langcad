/**
 * A sample sketch for the dev page: a 60 x 30 mm rectangle with horizontal and
 * vertical sides and two dimensions, and an 8 mm circle inside it, which
 * makes a closed region with a hole. Coordinates are in sketch plane mm.
 */
import type { SketchConstraint, SketchEntity } from '../../src/sketch/model/types';

export const SAMPLE_ENTITIES: SketchEntity[] = [
  { id: 'a', kind: 'point', x: 0, y: 0 },
  { id: 'b', kind: 'point', x: 60, y: 0 },
  { id: 'c', kind: 'point', x: 60, y: 30 },
  { id: 'd', kind: 'point', x: 0, y: 30 },
  { id: 'o', kind: 'point', x: 30, y: 15 },
  { id: 'l1', kind: 'line', start: 'a', end: 'b' },
  { id: 'l2', kind: 'line', start: 'b', end: 'c' },
  { id: 'l3', kind: 'line', start: 'c', end: 'd' },
  { id: 'l4', kind: 'line', start: 'd', end: 'a' },
  { id: 'k1', kind: 'circle', center: 'o', radius: 8 },
];

const pt = (entity: string) => ({ entity, point: 'self' as const });

export const SAMPLE_CONSTRAINTS: SketchConstraint[] = [
  { id: 'h1', enabled: true, constraint: { kind: 'horizontal', line: 'l1' } },
  { id: 'h3', enabled: true, constraint: { kind: 'horizontal', line: 'l3' } },
  { id: 'v2', enabled: true, constraint: { kind: 'vertical', line: 'l2' } },
  { id: 'v4', enabled: true, constraint: { kind: 'vertical', line: 'l4' } },
  { id: 'dw', enabled: true, constraint: { kind: 'horizontalDistance', a: pt('a'), b: pt('b'), value: { expr: '60 mm' } } },
  { id: 'dh', enabled: true, constraint: { kind: 'verticalDistance', a: pt('b'), b: pt('c'), value: { expr: '30 mm' } } },
  { id: 'dr', enabled: true, constraint: { kind: 'radius', entity: 'k1', value: { expr: '8 mm' } } },
];

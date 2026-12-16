// Test-only document builders for holes, patterns and mirrors. They build on the sample block (f2: 40 x 20 x 10 mm,
// bottom on the XY plane, top at z = 10). Top features sit on a reference plane at z = 10 (feature `rp`).

import type { Feature, ModelDocument, Parameter, PlaneRef, SketchConstraint, SketchEntity } from '../../src/schema/types';
import { sampleDocument } from '../../src/testing/fixtures';

const global = { kind: 'global' } as const;

export function param(id: string, name: string, expr: string): Parameter {
  return { id, name, kind: 'length', expr, scope: global };
}

export interface PointSpec {
  readonly id: string;
  /** Expressions for the distances from the sketch origin point `so`. */
  readonly x: string;
  readonly y: string;
}

/** A sketch whose point entities are fixed by distances from its origin point `so`. Fully constrained. */
const isZero = (expr: string): boolean => /^\s*-?0+(\.0+)?\s*(mm)?\s*$/.test(expr);

export function pointSketch(id: string, plane: PlaneRef, points: readonly PointSpec[]): Feature {
  const entities: SketchEntity[] = [{ id: 'so', kind: 'point', x: 0, y: 0 }];
  const constraints: SketchConstraint[] = [{ id: `${id}-fix`, enabled: true, constraint: { kind: 'fixed', point: { entity: 'so', point: 'self' } } }];
  // A zero size is refused (a size must be greater than zero), so a zero offset from the origin is a relation instead:
  // coincident with the origin for (0, 0); a horizontal or vertical line from the origin for a zero y or x.
  for (const p of points) {
    entities.push({ id: p.id, kind: 'point', x: 5, y: 5 });
    const zeroX = isZero(p.x);
    const zeroY = isZero(p.y);
    if (zeroX && zeroY) {
      constraints.push({ id: `${id}-${p.id}-o`, enabled: true, constraint: { kind: 'coincident', a: { entity: 'so', point: 'self' }, b: { entity: p.id, point: 'self' } } });
      continue;
    }
    if (zeroY) {
      entities.push({ id: `${p.id}-axis`, kind: 'line', start: 'so', end: p.id });
      constraints.push({ id: `${id}-${p.id}-y`, enabled: true, constraint: { kind: 'horizontal', line: `${p.id}-axis` } });
    } else {
      constraints.push({
        id: `${id}-${p.id}-y`,
        enabled: true,
        constraint: { kind: 'verticalDistance', a: { entity: 'so', point: 'self' }, b: { entity: p.id, point: 'self' }, value: { expr: p.y } },
      });
    }
    if (zeroX) {
      entities.push({ id: `${p.id}-col`, kind: 'line', start: 'so', end: p.id });
      constraints.push({ id: `${id}-${p.id}-x`, enabled: true, constraint: { kind: 'vertical', line: `${p.id}-col` } });
    } else {
      constraints.push({
        id: `${id}-${p.id}-x`,
        enabled: true,
        constraint: { kind: 'horizontalDistance', a: { entity: 'so', point: 'self' }, b: { entity: p.id, point: 'self' }, value: { expr: p.x } },
      });
    }
  }
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane, entities, constraints };
}

/** A rectangle with its corner at (x0, y0) from the sketch origin, lines l0..l3 and corners c0..c3. Fully constrained. */
export function rectangleFrom(id: string, plane: PlaneRef, x0: string, y0: string, w: string, h: string): Feature {
  const entities: SketchEntity[] = [
    { id: 'so', kind: 'point', x: 0, y: 0 },
    { id: 'c0', kind: 'point', x: 5, y: 5 },
    { id: 'c1', kind: 'point', x: 10, y: 5 },
    { id: 'c2', kind: 'point', x: 10, y: 10 },
    { id: 'c3', kind: 'point', x: 5, y: 10 },
    { id: 'l0', kind: 'line', start: 'c0', end: 'c1' },
    { id: 'l1', kind: 'line', start: 'c1', end: 'c2' },
    { id: 'l2', kind: 'line', start: 'c2', end: 'c3' },
    { id: 'l3', kind: 'line', start: 'c3', end: 'c0' },
  ];
  const c = (cid: string, constraint: SketchConstraint['constraint']): SketchConstraint => ({ id: `${id}-${cid}`, enabled: true, constraint });
  const origin = { entity: 'so', point: 'self' } as const;
  const constraints: SketchConstraint[] = [
    c('fix', { kind: 'fixed', point: origin }),
    c('x0', { kind: 'horizontalDistance', a: origin, b: { entity: 'c0', point: 'self' }, value: { expr: x0 } }),
    c('y0', { kind: 'verticalDistance', a: origin, b: { entity: 'c0', point: 'self' }, value: { expr: y0 } }),
    c('w', { kind: 'horizontalDistance', a: { entity: 'c0', point: 'self' }, b: { entity: 'c1', point: 'self' }, value: { expr: w } }),
    c('h', { kind: 'verticalDistance', a: { entity: 'c1', point: 'self' }, b: { entity: 'c2', point: 'self' }, value: { expr: h } }),
    c('hz0', { kind: 'horizontal', line: 'l0' }),
    c('hz2', { kind: 'horizontal', line: 'l2' }),
    c('vt1', { kind: 'vertical', line: 'l1' }),
    c('vt3', { kind: 'vertical', line: 'l3' }),
  ];
  return { id, name: `Sketch ${id}`, kind: 'sketch', suppressed: false, plane, entities, constraints };
}

/** The top reference plane: offset 10 mm up from the XY plane. */
export function topPlane(): Feature {
  return {
    id: 'rp',
    name: 'Top plane',
    kind: 'referencePlane',
    suppressed: false,
    spec: { method: 'offset', base: { kind: 'origin', plane: 'XY' }, distance: { expr: '10 mm' } },
  };
}

export const TOP: PlaneRef = { kind: 'referencePlane', featureId: 'rp' };

/** The sample block with the top plane, appended after its features. */
export function blockWithTopPlane(extraParams: readonly Parameter[] = []): ModelDocument {
  const base = sampleDocument({ fillet: false, chamfer: false });
  return { ...base, parameters: [...base.parameters, ...extraParams], features: [...base.features, topPlane()] };
}

/** A block of w x h x 10 mm with its origin at the middle of the bottom face: body `blk`, sketch `sb`. */
export function centredBlock(w: number, h: number): ModelDocument {
  const base = sampleDocument({ fillet: false, chamfer: false });
  return {
    ...base,
    parameters: [],
    features: [
      rectangleFrom('sb', { kind: 'origin', plane: 'XY' }, `${-w / 2} mm`, `${-h / 2} mm`, `${w} mm`, `${h} mm`),
      {
        id: 'blk',
        name: 'Block',
        kind: 'extrude',
        suppressed: false,
        profiles: [{ sketchId: 'sb', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
        direction: { kind: 'oneSide', flip: false },
        extent: { kind: 'blind', distance: { expr: '10 mm' } },
        operation: 'newBody',
      },
    ],
  };
}

/** A sketch with one circle of radius r centred at (cx, cy) in its plane. Its outer loop is `${id}r`. */
export function circleSketch(id: string, plane: PlaneRef, cx: number, cy: number, r: number): Feature {
  return {
    id,
    name: `Sketch ${id}`,
    kind: 'sketch',
    suppressed: false,
    plane,
    entities: [
      { id: `${id}c`, kind: 'point', x: cx, y: cy },
      { id: `${id}r`, kind: 'circle', center: `${id}c`, radius: r },
    ],
    constraints: [],
  };
}

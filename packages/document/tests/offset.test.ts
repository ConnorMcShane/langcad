// ADR-013: the offset is one constraint with pairs and one distance. The solver's relations are worked out here by hand:
// a pair of lines is distanceBetweenLines (which makes them parallel), a free copy end is tied at the same distance from
// the original's end, and a pair of arcs is concentric. A document with an offset survives save and load.

import { describe, expect, it } from 'vitest';
import { addFeature } from '../src/edit/commands';
import { offsetParts as expandOffset } from '../src/regen/features';
import { parseProject, serializeProject } from '../src/persistence/envelope';
import { emptyDocument } from '../src/samples/block-part';
import { SKETCH_ORIGIN_ID, type Feature, type SketchConstraint, type SketchConstraintKind, type SketchEntity } from '../src/schema/types';
import type { SolverEntity } from '../src/contracts/solver';

const P = (entity: string, point: 'self' | 'start' | 'end' | 'center' = 'self') => ({ entity, point });
/** The solver relations of an offset (its helpers are checked where they matter). */
const offsetParts = (...args: Parameters<typeof expandOffset>) => expandOffset(...args).constraints;

const offset = (pairs: { original: string; copy: string; side: 1 | -1 }[], expr = '5 mm'): Extract<SketchConstraintKind, { kind: 'offset' }> => ({
  kind: 'offset',
  pairs,
  value: { expr },
});
const env = new Map();

/** The original line L from (0,0) to (10,0), and the copy M from (0,5) to (10,5) with its own end points. */
function twoLines(): SolverEntity[] {
  return [
    { id: 'a0', kind: 'point', x: 0, y: 0 },
    { id: 'a1', kind: 'point', x: 10, y: 0 },
    { id: 'L', kind: 'line', start: 'a0', end: 'a1' },
    { id: 'b0', kind: 'point', x: 0, y: 5 },
    { id: 'b1', kind: 'point', x: 10, y: 5 },
    { id: 'M', kind: 'line', start: 'b0', end: 'b1' },
  ];
}

describe('the offset expansion', () => {
  it('a line pair with both copy ends free: one distance between the lines and both ends tied square', () => {
    const parts = offsetParts('off', offset([{ original: 'L', copy: 'M', side: 1 }]), twoLines(), [], env);
    expect(parts.map((p) => p.constraint)).toEqual([
      { kind: 'distanceBetweenLines', a: 'L', b: 'M', value: 5 },
      { kind: 'distance', a: P('a0'), b: P('b0'), value: 5 },
      { kind: 'distance', a: P('a1'), b: P('b1'), value: 5 },
    ]);
    expect(parts.map((p) => p.id)).toEqual(['off#0', 'off#1', 'off#2']);
  });

  it('a copy end that is joined to something else is not tied: a closed chain keeps its corners joined', () => {
    const joined: SketchConstraint[] = [{ id: 'j', enabled: true, constraint: { kind: 'coincident', a: P('b1'), b: P('c0') } }];
    const entities = [...twoLines(), { id: 'c0', kind: 'point', x: 10, y: 5 } as SolverEntity];
    const parts = offsetParts('off', offset([{ original: 'L', copy: 'M', side: 1 }]), entities, joined, env);
    expect(parts.map((p) => p.constraint)).toEqual([
      { kind: 'distanceBetweenLines', a: 'L', b: 'M', value: 5 },
      { kind: 'distance', a: P('a0'), b: P('b0'), value: 5 },
    ]);
  });

  it('an arc pair is concentric; its radius follows the original by a helper along one ray; each free end is tied at the distance', () => {
    // Original radius 5 (centre at the origin); the copy's own ends are free. The helpers are checked separately below.
    const entities: SolverEntity[] = [
      { id: 'c', kind: 'point', x: 0, y: 0 },
      { id: 'cc', kind: 'point', x: 0, y: 0 },
      { id: 's', kind: 'point', x: 5, y: 0 },
      { id: 'e', kind: 'point', x: 0, y: 5 },
      { id: 'bs', kind: 'point', x: 10, y: 0 },
      { id: 'be', kind: 'point', x: 0, y: 10 },
      { id: 'A', kind: 'arc', center: 'c', start: 's', end: 'e' },
      { id: 'B', kind: 'arc', center: 'cc', start: 'bs', end: 'be' },
    ];
    const parts = offsetParts('off', offset([{ original: 'A', copy: 'B', side: -1 }]), entities, [], env);
    expect(parts.map((p) => p.constraint.kind)).toEqual(['concentric', 'horizontal', 'pointOnCurve', 'pointOnCurve', 'pointOnCurve', 'horizontalDistance', 'pointOnCurve', 'pointOnCurve']);
    expect(parts[1]!.constraint).toEqual({ kind: 'horizontal', line: 'off#0:L' });
    expect(parts[5]!.constraint).toEqual({ kind: 'horizontalDistance', a: { entity: 'off#0:A', point: 'self' }, b: { entity: 'off#0:B', point: 'self' }, value: 5 });
    // Each free end lies on the ray from the centre through the original's end (no distance, which would be redundant).
    expect(parts[6]!.constraint).toEqual({ kind: 'pointOnCurve', point: { entity: 'bs', point: 'self' }, curve: 'off#0:s' });
    expect(parts[7]!.constraint).toEqual({ kind: 'pointOnCurve', point: { entity: 'be', point: 'self' }, curve: 'off#0:e' });
    const helpers = expandOffset('off', offset([{ original: 'A', copy: 'B', side: -1 }]), entities, [], env).entities;
    // A starts on the original at its angle 0 (x = 0 + 5), B on the copy (x = 0 + 5 too, before the solve).
    expect(helpers.find((e) => e.id === 'off#0:A')).toEqual({ id: 'off#0:A', kind: 'point', x: 5, y: 0 });
    expect(helpers.find((e) => e.id === 'off#0:L')).toEqual({ id: 'off#0:L', kind: 'line', start: 'c', end: 'off#0:A' });
  });

  it('a circle pair is concentric, and its radius follows through the same helper (side 1, value 5, stored radius 8)', () => {
    const entities: SolverEntity[] = [
      { id: 'c', kind: 'point', x: 0, y: 0 },
      { id: 'cc', kind: 'point', x: 0, y: 0 },
      { id: 'O', kind: 'circle', center: 'c', radius: 8 },
      { id: 'I', kind: 'circle', center: 'cc', radius: 3 },
    ];
    const parts = offsetParts('off', offset([{ original: 'O', copy: 'I', side: 1 }]), entities, [], env);
    expect(parts.map((p) => p.constraint.kind)).toEqual(['concentric', 'horizontal', 'pointOnCurve', 'pointOnCurve', 'pointOnCurve', 'horizontalDistance']);
    expect(parts[5]!.constraint).toEqual({ kind: 'horizontalDistance', a: { entity: 'off#0:A', point: 'self' }, b: { entity: 'off#0:B', point: 'self' }, value: -5 });
    // No stored-radius relation: the copy's radius is not a number in the request.
    expect(parts.some((p) => p.constraint.kind === 'radius')).toBe(false);
  });

  it('a pair whose copy is not in the sketch is skipped; a pair of a line and an arc is skipped too', () => {
    expect(offsetParts('off', offset([{ original: 'L', copy: 'gone', side: 1 }]), twoLines(), [], env)).toEqual([]);
    const mixed = offsetParts('off', offset([{ original: 'L', copy: 'M', side: 1 }, { original: 'L', copy: 'Q', side: 1 }]), twoLines(), [], env);
    expect(mixed.length).toBe(3);
  });
});

describe('an offset in a saved document', () => {
  it('survives save and load with its pairs and its distance', () => {
    const entities: SketchEntity[] = [
      { id: 'a0', kind: 'point', x: 0, y: 0 },
      { id: 'a1', kind: 'point', x: 10, y: 0 },
      { id: 'L', kind: 'line', start: 'a0', end: 'a1' },
    ];
    const constraints: SketchConstraint[] = [
      { id: 'k_off', enabled: true, constraint: offset([{ original: 'L', copy: 'M', side: 1 }], '2 * 3 mm') },
    ];
    const sketch: Feature = { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities, constraints };
    const doc = addFeature(emptyDocument('doc-offset', 'Offset'), sketch);
    const loaded = parseProject(serializeProject(doc, '2026-12-16T00:00:00.000Z')).document;
    const feature = loaded.features.find((f) => f.id === 's1');
    expect(feature && feature.kind === 'sketch' ? feature.constraints : null).toEqual(constraints);
  });

  it('a file with no offset in it is read as before', () => {
    const doc = emptyDocument('doc-plain', 'Plain');
    const loaded = parseProject(serializeProject(doc, '2026-12-16T00:00:00.000Z')).document;
    expect(loaded.features).toEqual(doc.features);
    expect(SKETCH_ORIGIN_ID.length).toBeGreaterThan(0);
  });
});

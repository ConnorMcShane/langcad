// The Move, Rotate and Scale dialogs (P8-03): each draft's validation in words, the step each one builds, the step the document
// accepts, and the draft that reads a stored step back for editing.
import { describe, expect, it } from 'vitest';
import { ANGLE, addFeature, blockWithHolePart, emptyDocument, type AxisRef, type ModelDocument, type RotateFeature, type TopoRef } from '@cad/document';
import { checkScalar } from './feature-forms';
import type { BuildContext } from './feature-forms';
import {
  buildMove,
  buildRotate,
  buildScale,
  defaultMoveDraft,
  defaultRotateDraft,
  defaultScaleDraft,
  draftFromMove,
  draftFromRotate,
  draftFromScale,
  moveSummary,
  rotateSummary,
  scaleSummary,
  type MoveDraft,
  type RotateDraft,
  type ScaleDraft,
} from './transform-forms';

/** A part with one block, body id f1. The step is added to it, so the document's own checks run on the step. */
const doc: ModelDocument = blockWithHolePart(emptyDocument());
const BODY = 'f1';
const env = new Map() as BuildContext['env'];
const ctx = (featureId = 'tf'): BuildContext => ({ doc, featureId, env, refOf: () => undefined });

const edgeAxis: TopoRef = { featureId: 'f1', type: 'edge', key: 'f1/edge:top', fingerprint: { type: 'edge', geom: 'line', centroid: [0, 0, 10], axis: [1, 0, 0] }, cardinality: 'one' } as unknown as TopoRef;

const move = (over: Partial<MoveDraft> = {}): MoveDraft => ({ ...defaultMoveDraft('Move 1', BODY), ...over });
const rotate = (over: Partial<RotateDraft> = {}): RotateDraft => ({ ...defaultRotateDraft('Rotate 1', BODY), ...over });
const scale = (over: Partial<ScaleDraft> = {}): ScaleDraft => ({ ...defaultScaleDraft('Scale 1', BODY), ...over });

/** The document accepts the step: adding it does not throw, and the step is the last feature of the new document. */
function accepted(feature: Parameters<typeof addFeature>[1]): void {
  const next = addFeature(doc, feature);
  expect(next.features.at(-1)).toEqual(feature);
}

describe('move: validation', () => {
  it('a body must be chosen, and the field says how', () => {
    const r = buildMove(move({ target: '' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.target).toBe('Choose the body to move: tick it in the list.');
  });

  it('an offset must be a length: a bare number is mm, an angle is refused in words', () => {
    const r = buildMove(move({ z: '5 deg' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.offset).toBe('Use a length, such as 25 mm, 1 in or 2.5 cm.');
  });

  it('an unknown name in an offset is refused in words', () => {
    const r = buildMove(move({ x: 'nosuch' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.offset).toMatch(/^Unknown name/);
  });

  it('a name is needed', () => {
    const r = buildMove(move({ name: '  ' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.name).toBe('Give the feature a name.');
  });
});

describe('move: the step', () => {
  it('builds a move of the body by the offset, a bare number taking mm, with any sign and zero allowed', () => {
    const r = buildMove(move({ x: '10', y: '-5', z: '0' }), ctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.feature).toEqual({
        id: 'tf',
        name: 'Move 1',
        kind: 'move',
        suppressed: false,
        target: BODY,
        offset: { x: { expr: '10 mm' }, y: { expr: '-5 mm' }, z: { expr: '0 mm' } },
        copy: false,
      });
    }
  });

  it('Copy is stored, so the moved body is a new body', () => {
    const r = buildMove(move({ copy: true }), ctx());
    expect(r.ok && r.feature.kind === 'move' && r.feature.copy).toBe(true);
  });

  it('the document accepts the step on the block', () => {
    const r = buildMove(move({ x: '10 mm', copy: true }), ctx());
    if (!r.ok) throw new Error(r.message);
    accepted(r.feature);
  });

  it('the summary says what the step does, and that it is a copy', () => {
    expect(moveSummary(move({ x: '10 mm', copy: true }), 'Block')).toBe('Move Block by 10 mm, 0 mm and 0 mm along X, Y and Z, as a copy.');
  });

  it('a stored move reads back as the same draft', () => {
    const r = buildMove(move({ x: '3 mm', y: '0 mm', z: '-2 mm', copy: true }), ctx('stored'));
    if (!r.ok || r.feature.kind !== 'move') throw new Error('build failed');
    expect(draftFromMove(r.feature)).toEqual(move({ x: '3 mm', y: '0 mm', z: '-2 mm', copy: true }));
  });
});

describe('rotate: validation', () => {
  it('an axis must be chosen when no stored axis is kept', () => {
    const r = buildRotate(rotate({ axis: null }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.axis).toBe('Choose the axis: X, Y or Z through the model origin.');
  });

  it('an angle must be an angle: a length is refused in words', () => {
    const r = buildRotate(rotate({ angle: '5 mm' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.angle).toBe('Use an angle, such as 45 deg.');
  });

  it('an empty angle is refused in words', () => {
    const r = buildRotate(rotate({ angle: '' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.angle).toBe('Enter an angle, such as 45 deg.');
  });

  it('a body must be chosen', () => {
    const r = buildRotate(rotate({ target: '' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.target).toBe('Choose the body to rotate: tick it in the list.');
  });
});

describe('rotate: the step', () => {
  it('an origin axis and an angle in degrees: the angle is stored with its unit and is a right angle in radians', () => {
    const r = buildRotate(rotate({ axis: 'Z', angle: '90' }), ctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.feature).toEqual({ id: 'tf', name: 'Rotate 1', kind: 'rotate', suppressed: false, target: BODY, axis: { kind: 'originAxis', axis: 'Z' }, angle: { expr: '90 deg' }, copy: false });
    }
    const angle = checkScalar('90', ANGLE, env);
    expect(angle.ok && Math.abs(angle.value - Math.PI / 2) < 1e-12).toBe(true);
  });

  it('a negative angle turns the other way and is kept', () => {
    const r = buildRotate(rotate({ angle: '-45 deg' }), ctx());
    expect(r.ok && r.feature.kind === 'rotate' && r.feature.angle.expr).toBe('-45 deg');
  });

  it('a stored edge or cylinder axis is kept when no origin axis is chosen', () => {
    const kept: AxisRef = { kind: 'edge', edge: edgeAxis };
    const r = buildRotate(rotate({ axis: null, keptAxis: kept }), ctx());
    expect(r.ok && r.feature.kind === 'rotate' && r.feature.axis).toEqual(kept);
  });

  it('a sketch line picked in the view is kept as the axis, and the document accepts it (P8-06)', () => {
    const line: AxisRef = { kind: 'sketchLine', sketchId: 'sk1', lineId: 'l1' };
    const r = buildRotate(rotate({ axis: null, keptAxis: line, angle: '90 deg' }), ctx());
    if (!r.ok || r.feature.kind !== 'rotate') throw new Error('build failed');
    expect(r.feature.axis).toEqual(line);
    expect(r.feature.axis).toEqual({ kind: 'sketchLine', sketchId: 'sk1', lineId: 'l1' });
    expect(Object.keys(r.feature.axis).sort()).toEqual(['kind', 'lineId', 'sketchId']);
    expect(rotateSummary(rotate({ axis: null, keptAxis: line, angle: '90 deg' }), 'Block', 'the line of Sketch 1')).toBe(
      'Turn Block by 90 deg about the line of Sketch 1.',
    );
  });

  it('a stored sketch-line rotate reads back with its line kept, and no origin axis', () => {
    const line: AxisRef = { kind: 'sketchLine', sketchId: 'sk1', lineId: 'l1' };
    const r = buildRotate(rotate({ axis: null, keptAxis: line, angle: '15 deg' }), ctx('stored'));
    if (!r.ok || r.feature.kind !== 'rotate') throw new Error('build failed');
    const back = draftFromRotate(r.feature);
    expect(back.axis).toBeNull();
    expect(back.keptAxis).toEqual(line);
  });

  it('the document accepts an origin-axis rotate with Copy', () => {
    const r = buildRotate(rotate({ axis: 'X', angle: '30 deg', copy: true }), ctx());
    if (!r.ok) throw new Error(r.message);
    accepted(r.feature);
  });

  it('the summary names the axis, or the kept axis', () => {
    expect(rotateSummary(rotate({ axis: 'Y', angle: '90 deg' }), 'Block')).toBe('Turn Block by 90 deg about the Y axis.');
    expect(rotateSummary(rotate({ axis: null, angle: '90 deg', copy: true }), 'Block')).toBe('Turn Block by 90 deg about the kept axis, as a copy.');
  });

  it('a stored origin-axis rotate reads back as the same draft; an edge axis is kept, not replaced', () => {
    const r = buildRotate(rotate({ axis: 'Y', angle: '15 deg' }), ctx('stored'));
    if (!r.ok || r.feature.kind !== 'rotate') throw new Error('build failed');
    expect(draftFromRotate(r.feature)).toEqual(rotate({ axis: 'Y', angle: '15 deg' }));

    const edge: RotateFeature = { ...r.feature, axis: { kind: 'edge', edge: edgeAxis } };
    const back = draftFromRotate(edge);
    expect(back.axis).toBeNull();
    expect(back.keptAxis).toEqual({ kind: 'edge', edge: edgeAxis });
    const rebuilt = buildRotate(back, ctx('stored'));
    expect(rebuilt.ok && rebuilt.feature.kind === 'rotate' && rebuilt.feature.axis).toEqual({ kind: 'edge', edge: edgeAxis });
  });
});

describe('scale: validation', () => {
  it('a factor of zero or below is refused: the factor must be above zero', () => {
    for (const f of ['0', '-1']) {
      const r = buildScale(scale({ factor: f }), ctx());
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.factor).toBe('The factor must be greater than zero. A factor of 1 keeps the size.');
    }
  });

  it('a factor with a unit, or words, is refused: a plain number is wanted', () => {
    for (const f of ['2 mm', 'big']) {
      const r = buildScale(scale({ factor: f }), ctx());
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.factor).toBe('The factor must be a plain number greater than zero, such as 2. A factor of 1 keeps the size.');
    }
  });

  it('a body must be chosen', () => {
    const r = buildScale(scale({ target: '' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.target).toBe('Choose the body to scale: tick it in the list.');
  });
});

describe('scale: the step', () => {
  it('a uniform factor of 2 about the origin, stored as the typed number', () => {
    const r = buildScale(scale({ factor: '2' }), ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.feature).toEqual({ id: 'tf', name: 'Scale 1', kind: 'scale', suppressed: false, target: BODY, factor: { expr: '2' }, copy: false });
  });

  it('the document accepts the scale with Copy', () => {
    const r = buildScale(scale({ factor: '0.5', copy: true }), ctx());
    if (!r.ok) throw new Error(r.message);
    accepted(r.feature);
  });

  it('the summary says the factor and that the origin is the centre', () => {
    expect(scaleSummary(scale({ factor: '2' }), 'Block')).toBe('Scale Block by 2 about the model origin.');
  });

  it('a stored scale reads back as the same draft', () => {
    const r = buildScale(scale({ factor: '1.5', copy: true }), ctx('stored'));
    if (!r.ok || r.feature.kind !== 'scale') throw new Error('build failed');
    expect(draftFromScale(r.feature)).toEqual(scale({ factor: '1.5', copy: true }));
  });
});

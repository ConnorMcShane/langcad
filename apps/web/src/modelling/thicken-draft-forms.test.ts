// The Thicken and Draft dialogs (P8-04): each draft's validation in words, the step each builds from the picked faces, the step the
// document accepts, and the draft that reads a stored step back for editing.
import { describe, expect, it } from 'vitest';
import { addFeature, blockWithHolePart, emptyDocument, type AxisRef, type DraftFeature, type ModelDocument, type ThickenFeature, type TopoRef } from '@cad/document';
import type { BuildContext, Pick } from './feature-forms';
import { buildThicken, buildTilt, defaultThickenDraft, defaultTiltDraft, draftFromThicken, draftFromTilt, thickenSummary, tiltSummary, type ThickenDraft, type TiltDraft } from './thicken-draft-forms';

/** A part with one block (body f1, sketch s1). The step is added to it, so the document's own checks run on the step. */
const doc: ModelDocument = blockWithHolePart(emptyDocument());
const BODY = 'f1';
const env = new Map() as BuildContext['env'];

/** A face reference on the block: the key is the stable name the document keeps, never a triangle index. */
function faceRef(key: string): TopoRef {
  return { featureId: BODY, type: 'face', key, fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 10], axis: [0, 0, 1] }, cardinality: 'one' } as unknown as TopoRef;
}

/** An edge reference on the block, by its stable key. */
function edgeRef(key: string): TopoRef {
  return { featureId: BODY, type: 'edge', key, fingerprint: { type: 'edge', geom: 'line', centroid: [0, 0, 10], axis: [1, 0, 0] }, cardinality: 'one' } as unknown as TopoRef;
}

/** A pick of a face on a body, as the viewport makes it. */
const pick = (index: number, bodyId = BODY): Pick => ({ bodyId, index, key: `${bodyId}/face:${index}` });

/** The build context: every pick resolves to a face reference, unless `gone` names it. */
const ctx = (gone: readonly string[] = [], featureId = 'th'): BuildContext => ({
  doc,
  featureId,
  env,
  refOf: (p) => (gone.includes(p.key) ? undefined : faceRef(p.key)),
});

const thicken = (over: Partial<ThickenDraft> = {}): ThickenDraft => ({ ...defaultThickenDraft('Thicken 1'), ...over });
const tilt = (over: Partial<TiltDraft> = {}): TiltDraft => ({ ...defaultTiltDraft('Draft 1'), ...over });

/** The document accepts the step: adding it does not throw, and the step is the last feature of the new document. */
function accepted(feature: Parameters<typeof addFeature>[1]): void {
  const next = addFeature(doc, feature);
  expect(next.features.at(-1)).toEqual(feature);
}

describe('thicken: validation', () => {
  it('a face must be picked, and the field says how', () => {
    const r = buildThicken(thicken(), [], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.faces).toBe('Pick at least one face in the viewport.');
  });

  it('the faces must all be on one body', () => {
    const r = buildThicken(thicken(), [pick(0), pick(1, 'f2')], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.faces).toBe('The faces must all be on one body.');
  });

  it('a picked face that the body no longer has is refused, and never replaced by another face', () => {
    const r = buildThicken(thicken(), [pick(0)], ctx([pick(0).key]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.faces).toBe('One of the faces is no longer on the model. Pick it again.');
  });

  it('a thickness must be a length above zero: zero is refused in words', () => {
    const r = buildThicken(thicken({ thickness: '0 mm' }), [pick(0)], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.thickness).toBe('Enter a length greater than 0.');
  });

  it('a thickness given as an angle is refused in words', () => {
    const r = buildThicken(thicken({ thickness: '5 deg' }), [pick(0)], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.thickness).toBe('Use a length, such as 25 mm, 1 in or 2.5 cm.');
  });

  it('a name is needed', () => {
    const r = buildThicken(thicken({ name: '  ' }), [pick(0)], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.name).toBe('Give the feature a name.');
  });
});

describe('thicken: the step', () => {
  it('builds the step on the body of the picked faces, in pick order, with the thickness as typed', () => {
    const r = buildThicken(thicken({ thickness: '2 mm' }), [pick(3), pick(1)], ctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.feature).toEqual({
        id: 'th',
        name: 'Thicken 1',
        kind: 'thicken',
        suppressed: false,
        target: BODY,
        faces: [faceRef(pick(3).key), faceRef(pick(1).key)],
        thickness: { expr: '2 mm' },
        direction: 'outward',
      });
    }
  });

  it('inward is stored as inward', () => {
    const r = buildThicken(thicken({ direction: 'inward' }), [pick(0)], ctx());
    expect(r.ok && r.feature.kind === 'thicken' ? r.feature.direction : null).toBe('inward');
  });

  it('the document accepts the step on the block', () => {
    const r = buildThicken(thicken({ thickness: '2 mm' }), [pick(0)], ctx());
    if (!r.ok) throw new Error('the thicken step should build');
    accepted(r.feature);
  });

  it('a stored thicken reads back as the same draft', () => {
    const f: ThickenFeature = { id: 'th', name: 'Wall', kind: 'thicken', suppressed: false, target: BODY, faces: [faceRef('f1/face:0')], thickness: { expr: '3 mm' }, direction: 'inward' };
    expect(draftFromThicken(f)).toEqual({ kind: 'thicken', name: 'Wall', thickness: '3 mm', direction: 'inward' });
  });

  it('the summary says the faces, the direction and the thickness', () => {
    expect(thickenSummary(thicken({ thickness: '2 mm' }), 1, 'Block')).toBe('Thicken 1 face of Block outward by 2 mm.');
    expect(thickenSummary(thicken({ thickness: '2 mm', direction: 'inward' }), 3, 'Block')).toBe('Thicken 3 faces of Block inward by 2 mm.');
  });
});

describe('draft: validation', () => {
  it('an angle must be above zero: zero is refused in words', () => {
    const r = buildTilt(tilt({ angle: '0 deg' }), [pick(0)], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.angle).toBe('Enter an angle greater than 0.');
  });

  it('an angle must be an angle: a length is refused in words', () => {
    const r = buildTilt(tilt({ angle: '5 mm' }), [pick(0)], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.angle).toBe('Use an angle, such as 45 deg.');
  });

  it('a pull direction must be chosen when no stored axis is kept', () => {
    const r = buildTilt(tilt({ pull: null }), [pick(0)], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.axis).toBe('Choose the pull direction: X, Y or Z through the model origin.');
  });

  it('a face must be picked', () => {
    const r = buildTilt(tilt(), [], ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.faces).toBe('Pick at least one face in the viewport.');
  });
});

describe('draft: the step', () => {
  it('builds the step with an origin pull axis, the neutral plane and the angle in degrees stored with its unit', () => {
    const r = buildTilt(tilt({ pull: 'Y', neutral: { kind: 'origin', plane: 'XZ' }, angle: '7 deg' }), [pick(2)], ctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.feature).toEqual({
        id: 'th',
        name: 'Draft 1',
        kind: 'draft',
        suppressed: false,
        target: BODY,
        faces: [faceRef(pick(2).key)],
        pull: { kind: 'originAxis', axis: 'Y' },
        neutral: { kind: 'origin', plane: 'XZ' },
        angle: { expr: '7 deg' },
      });
    }
  });

  it('a kept edge or cylinder pull axis is stored as it was, when no origin axis is chosen', () => {
    const kept: AxisRef = { kind: 'edge', edge: edgeRef('f1/edge:top') };
    const r = buildTilt(tilt({ pull: null, keptPull: kept }), [pick(0)], ctx());
    expect(r.ok && r.feature.kind === 'draft' ? r.feature.pull : null).toEqual(kept);
  });

  it('the document accepts the draft on the block', () => {
    const r = buildTilt(tilt(), [pick(0)], ctx());
    if (!r.ok) throw new Error('the draft step should build');
    accepted(r.feature);
  });

  it('a stored draft reads back as the same draft; an edge pull axis is kept, not replaced', () => {
    const origin: DraftFeature = { id: 'd', name: 'Draft 2', kind: 'draft', suppressed: false, target: BODY, faces: [faceRef('f1/face:0')], pull: { kind: 'originAxis', axis: 'X' }, neutral: { kind: 'origin', plane: 'YZ' }, angle: { expr: '4 deg' } };
    expect(draftFromTilt(origin)).toEqual({ kind: 'draft', name: 'Draft 2', pull: 'X', keptPull: undefined, neutral: { kind: 'origin', plane: 'YZ' }, angle: '4 deg' });
    const edge: AxisRef = { kind: 'edge', edge: edgeRef('f1/edge:top') };
    const kept = draftFromTilt({ ...origin, pull: edge });
    expect(kept.pull).toBeNull();
    expect(kept.keptPull).toEqual(edge);
  });

  it('the summary names the pull, the angle and the neutral plane', () => {
    expect(tiltSummary(tilt({ pull: 'Z', angle: '5 deg' }), 2, 'Block', 'the XY plane')).toBe('Draft 2 faces of Block by 5 deg about the Z axis, held at the XY plane.');
  });
});

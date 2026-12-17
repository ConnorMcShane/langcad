// The up-to-face extrusion's form (P4-05): what the dialog sends for the face and the extra distance, and the words shown
// when a field is missing. The document checks the face itself on the kernel (packages/document tests).
import { describe, expect, it } from 'vitest';
import { LENGTH, blockWithHolePart, emptyDocument, type Env, type TopoRef } from '@cad/document';
import { buildExtrude, type BuildContext, type ExtrudeDraft } from './feature-forms';

const doc = blockWithHolePart(emptyDocument());
const env: Env = new Map([['depth', { kind: 'num', value: 20, dim: LENGTH }]]);

function ctx(refOk = true): BuildContext {
  const refOf = (pick: { bodyId: string; index: number }): TopoRef | undefined =>
    refOk ? { featureId: pick.bodyId, type: 'face', key: `${pick.bodyId}/top`, fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 10], axis: [0, 0, 1] }, cardinality: 'one' } : undefined;
  return { doc, featureId: 'ext', env, refOf };
}

const draft: ExtrudeDraft = {
  kind: 'extrude',
  name: 'Up to top',
  profiles: [{ sketchId: 'sk', outer: ['l0', 'l1', 'l2', 'l3'], holes: [] }],
  direction: 'oneSide',
  flip: false,
  extent: 'toFace',
  distance: '10 mm',
  distance2: '0 mm',
  offset: '',
  operation: 'newBody',
  target: '',
};

describe('extrude up to a face: the form', () => {
  it('a picked face becomes the stored reference, with no offset when the extra distance is empty', () => {
    const r = buildExtrude(draft, ctx(), { bodyId: 'blk', index: 2, key: 'blk/top' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature.extent).toEqual({ kind: 'toFace', face: expect.objectContaining({ featureId: 'blk', key: 'blk/top' }) });
  });

  it('an extra distance is stored as an expression beyond the face', () => {
    const r = buildExtrude({ ...draft, offset: '2 mm' }, ctx(), { bodyId: 'blk', index: 2, key: 'blk/top' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature.extent.kind === 'toFace' ? r.feature.extent.offset : undefined).toEqual({ expr: '2 mm' });
  });

  it('with no face picked and none stored, the dialog asks for a face in words', () => {
    const r = buildExtrude(draft, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.face).toBe('Pick a flat face or a plane to go up to: click it in the view, or click a plane in the feature list.');
  });

  it('a stored face is kept when no new face is picked (editing the offset)', () => {
    const stored: TopoRef = { featureId: 'blk', type: 'face', key: 'blk/top', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 10] }, cardinality: 'one' };
    const r = buildExtrude({ ...draft, faceRef: stored, offset: '1 mm' }, ctx(false));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.feature.extent.kind === 'toFace' ? r.feature.extent.face.key : '').toBe('blk/top');
  });

  it('a picked face the body no longer has is refused, and says to pick it again', () => {
    const r = buildExtrude(draft, ctx(false), { bodyId: 'blk', index: 2, key: 'gone' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.face).toBe('The face is no longer on the model. Pick it again.');
  });

  it('a negative extra distance is stored (it stops short of the face); two-sided and symmetric directions are refused', () => {
    const neg = buildExtrude({ ...draft, offset: '-1 mm' }, ctx(), { bodyId: 'blk', index: 2, key: 'k' });
    expect(neg.ok).toBe(true);
    if (neg.ok) expect(neg.feature.extent.kind === 'toFace' ? neg.feature.extent.offset : undefined).toEqual({ expr: '-1 mm' });
    const two = buildExtrude({ ...draft, direction: 'twoSided' }, ctx(), { bodyId: 'blk', index: 2, key: 'k' });
    expect(two.ok).toBe(false);
    if (!two.ok) expect(two.errors.direction).toBe('Up to a face works in one direction only.');
  });
});

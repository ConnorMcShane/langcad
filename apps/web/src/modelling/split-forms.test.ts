// The Split dialog's draft (P7-01): the plane it can take, the build of the split feature, and the stored feature it reads back.
import { describe, expect, it } from 'vitest';
import type { ModelDocument, PlaneRef, SplitFeature, TopoRef } from '@cad/document';
import { buildSplit, defaultSplitDraft, draftFromSplit, planeOfListRow, splitSummary, type SplitDraft } from './split-forms';
import type { BuildContext, Pick } from './feature-forms';

const doc = { parameters: [], features: [], bodies: [] } as unknown as ModelDocument;
const face: TopoRef = { featureId: 'f2', type: 'face', key: 'f2/cap:top', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 10], axis: [0, 0, 1] }, cardinality: 'one' };
const ctx = (refOk = true): BuildContext => ({ doc, featureId: 'sp', env: {} as BuildContext['env'], refOf: () => (refOk ? face : undefined) });
const draft = (over: Partial<SplitDraft> = {}): SplitDraft => ({ ...defaultSplitDraft('Split 1', 'f2'), ...over });
const XY: PlaneRef = { kind: 'origin', plane: 'XY' };

describe('split draft: the plane from the feature list', () => {
  it('an origin plane row is the origin plane', () => {
    expect(planeOfListRow('plane-xz', false)).toEqual({ kind: 'origin', plane: 'XZ' });
  });
  it('a reference plane is named by its feature id; another row is not a plane', () => {
    expect(planeOfListRow('rp', true)).toEqual({ kind: 'referencePlane', featureId: 'rp' });
    expect(planeOfListRow('origin', false)).toBeNull();
  });
});

describe('split draft: build', () => {
  it('a body and a plane give a split feature that keeps both sides and is not flipped', () => {
    const r = buildSplit(draft({ plane: XY }), ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.feature).toEqual({ id: 'sp', name: 'Split 1', kind: 'split', suppressed: false, target: 'f2', plane: XY, keep: 'both', flip: false });
  });

  it('a flat face picked in the view is the plane, and the body it is on is kept as the face', () => {
    const pick: Pick = { bodyId: 'f2', index: 5, key: 'f2/cap:top' };
    const r = buildSplit(draft(), ctx(), pick);
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.feature as SplitFeature).plane).toEqual({ kind: 'face', target: 'f2', face });
  });

  it('no plane is refused in words, and the field names the plane', () => {
    const r = buildSplit(draft(), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.plane).toBe('Choose the cutting plane: an origin plane or a plane from the list, or click a flat face in the view.');
  });

  it('no body is refused, and the field names the body', () => {
    const r = buildSplit(draft({ target: '', plane: XY }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.target).toBe('Choose the body to cut: click a body in the view, or tick it in the list.');
  });

  it('a face picked in the view that is no longer on the model is refused', () => {
    const r = buildSplit(draft(), ctx(false), { bodyId: 'f2', index: 0, key: 'gone' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.plane).toBe('The face is no longer on the model. Pick it again.');
  });

  it('a blank name is refused', () => {
    const r = buildSplit(draft({ name: '  ', plane: XY }), ctx());
    expect(r.ok).toBe(false);
  });

  it('keep one and flip are stored as chosen', () => {
    const r = buildSplit(draft({ plane: XY, keep: 'one', flip: true }), ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.feature).toMatchObject({ keep: 'one', flip: true });
  });
});

describe('split draft: reading a stored split back, and the result sentence', () => {
  it('a stored split reads back to the same draft', () => {
    const stored: SplitFeature = { id: 'sp', name: 'Split 1', kind: 'split', suppressed: false, target: 'f2', plane: XY, keep: 'one', flip: true };
    expect(draftFromSplit(stored)).toEqual({ kind: 'split', name: 'Split 1', target: 'f2', plane: XY, keep: 'one', flip: true });
  });

  it('the result says cut in two, or keep one side, and names the flip', () => {
    expect(splitSummary(draft({ plane: XY }), 'Block', 'the XY plane')).toBe('Cut Block in two with the XY plane.');
    expect(splitSummary(draft({ plane: XY, keep: 'one', flip: true }), 'Block', 'the XY plane')).toBe('Keep one side of Block with the XY plane, flipped.');
  });
});

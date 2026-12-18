// The Rib and Surface dialogs (P8-04): each draft's validation in words, the step each builds from a chain of sketch curves, the
// step the document accepts, and the draft that reads a stored step back for editing.
import { describe, expect, it } from 'vitest';
import { addFeature, blockWithHolePart, emptyDocument, type ModelDocument, type RibFeature, type SurfaceFeature } from '@cad/document';
import type { BuildContext } from './feature-forms';
import {
  buildRib,
  buildSurface,
  defaultRibDraft,
  defaultSurfaceDraft,
  draftFromRib,
  draftFromSurface,
  ribSummary,
  surfaceSummary,
  type RibDraft,
  type SurfaceDraft,
} from './rib-surface-forms';

/** A part with one block (body f1) and a rectangle sketch s1 whose curves are e1 to e4. */
const doc: ModelDocument = blockWithHolePart(emptyDocument());
const BODY = 'f1';
const SKETCH = 's1';
const env = new Map() as BuildContext['env'];
const ctx = (featureId = 'rb'): BuildContext => ({ doc, featureId, env, refOf: () => undefined });

const rib = (over: Partial<RibDraft> = {}): RibDraft => ({ ...defaultRibDraft('Rib 1', BODY), sketch: SKETCH, curves: ['e1', 'e2'], ...over });
const surface = (over: Partial<SurfaceDraft> = {}): SurfaceDraft => ({ ...defaultSurfaceDraft('Surface 1'), sketch: SKETCH, curves: ['e1', 'e2', 'e3', 'e4'], ...over });

/** The document accepts the step: adding it does not throw, and the step is the last feature of the new document. */
function accepted(feature: Parameters<typeof addFeature>[1]): void {
  const next = addFeature(doc, feature);
  expect(next.features.at(-1)).toEqual(feature);
}

describe('rib: validation', () => {
  it('a body must be chosen to join, and the field says how', () => {
    const r = buildRib(rib({ target: '' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.target).toBe('Choose the body to join the rib to: tick it in the list.');
  });

  it('a chain of curves must be chosen, and the field says how', () => {
    const r = buildRib(rib({ sketch: '', curves: [] }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.path).toMatch(/^Choose the curves: the lines and arcs of one sketch, in order\./);
  });

  it('a thickness must be a length above zero', () => {
    const r = buildRib(rib({ thickness: '0 mm' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.thickness).toBe('Enter a length greater than 0.');
  });

  it('a depth given as an angle is refused in words', () => {
    const r = buildRib(rib({ depth: '5 deg' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.depth).toBe('Use a length, such as 25 mm, 1 in or 2.5 cm.');
  });

  it('a name is needed', () => {
    const r = buildRib(rib({ name: '' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.name).toBe('Give the feature a name.');
  });
});

describe('rib: the step', () => {
  it('builds a rib on the chain, joined to the body, with the placement, thickness, depth and flip as chosen', () => {
    const r = buildRib(rib({ thickness: '2 mm', placement: 'otherSide', depth: '5 mm', flip: true }), ctx('rb'));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.feature).toEqual({
        id: 'rb',
        name: 'Rib 1',
        kind: 'rib',
        suppressed: false,
        target: BODY,
        sketchId: SKETCH,
        curves: ['e1', 'e2'],
        thickness: { expr: '2 mm' },
        placement: 'otherSide',
        depth: { expr: '5 mm' },
        flip: true,
      });
    }
  });

  it('the default rib is 2 mm thick, centred, 5 mm deep and not flipped', () => {
    const r = buildRib(rib(), ctx());
    expect(r.ok && r.feature.kind === 'rib' ? [r.feature.thickness.expr, r.feature.placement, r.feature.depth.expr, r.feature.flip] : null).toEqual(['2 mm', 'centred', '5 mm', false]);
  });

  it('the document accepts the rib on the block', () => {
    const r = buildRib(rib(), ctx());
    if (!r.ok) throw new Error('the rib step should build');
    accepted(r.feature);
  });

  it('a stored rib reads back as the same draft', () => {
    const f: RibFeature = { id: 'rb', name: 'Web', kind: 'rib', suppressed: false, target: BODY, sketchId: SKETCH, curves: ['e2', 'e3'], thickness: { expr: '3 mm' }, placement: 'oneSide', depth: { expr: '8 mm' }, flip: true };
    expect(draftFromRib(f)).toEqual({ kind: 'rib', name: 'Web', target: BODY, sketch: SKETCH, curves: ['e2', 'e3'], thickness: '3 mm', placement: 'oneSide', depth: '8 mm', flip: true });
  });

  it('the summary says the thickness, the side, the depth and the body', () => {
    expect(ribSummary(rib({ thickness: '2 mm', depth: '5 mm', placement: 'centred' }), 'Block')).toBe('Add a rib 2 mm thick (centred), 5 mm deep, to Block.');
    expect(ribSummary(rib({ placement: 'oneSide', flip: true }), '')).toBe('Add a rib 2 mm thick (one side), 5 mm deep, to the body, flipped.');
  });
});

describe('surface: validation', () => {
  it('a chain of curves must be chosen', () => {
    const r = buildSurface(surface({ sketch: '', curves: [] }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.path).toMatch(/^Choose the curves/);
  });

  it('a depth must be a length above zero: zero is refused in words', () => {
    const r = buildSurface(surface({ depth: '0 mm' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.depth).toBe('Enter a length greater than 0.');
  });

  it('a name is needed', () => {
    const r = buildSurface(surface({ name: ' ' }), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.name).toBe('Give the feature a name.');
  });
});

describe('surface: the step', () => {
  it('builds a surface from the chain, with its depth and flip; it has no body to join', () => {
    const r = buildSurface(surface({ depth: '10 mm', flip: true }), ctx('sf'));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.feature).toEqual({ id: 'sf', name: 'Surface 1', kind: 'surface', suppressed: false, sketchId: SKETCH, curves: ['e1', 'e2', 'e3', 'e4'], depth: { expr: '10 mm' }, flip: true });
      expect('target' in r.feature).toBe(false);
    }
  });

  it('the document accepts the surface on the block', () => {
    const r = buildSurface(surface(), ctx());
    if (!r.ok) throw new Error('the surface step should build');
    accepted(r.feature);
  });

  it('a stored surface reads back as the same draft', () => {
    const f: SurfaceFeature = { id: 'sf', name: 'Skin', kind: 'surface', suppressed: false, sketchId: SKETCH, curves: ['e1'], depth: { expr: '4 mm' }, flip: false };
    expect(draftFromSurface(f)).toEqual({ kind: 'surface', name: 'Skin', sketch: SKETCH, curves: ['e1'], depth: '4 mm', flip: false });
  });

  it('the summary says the depth and whether it is flipped', () => {
    expect(surfaceSummary(surface({ depth: '10 mm' }))).toBe('Make a surface 10 mm deep from the chain of curves.');
    expect(surfaceSummary(surface({ depth: '3 mm', flip: true }))).toBe('Make a surface 3 mm deep from the chain of curves, flipped.');
  });
});

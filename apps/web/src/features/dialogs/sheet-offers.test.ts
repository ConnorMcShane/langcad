// The feature-list rows that fill the Rib, Surface and Draft dialogs (P8-04): a sketch row is the chain, a body row is the body a
// rib joins, and a plane row is a draft's neutral plane. Anything that does not fit is refused in words, and the draft is not changed.
import { describe, expect, it, vi } from 'vitest';
import { blockWithHolePart, emptyDocument, type ModelDocument } from '@cad/document';
import type { ListItem } from './dialog-session';
import { offerRibFromList, offerSurfaceFromList, offerTiltFromList } from './sheet-offers';

const doc: ModelDocument = blockWithHolePart(emptyDocument());
const BODIES = ['f1'];

describe('rib: feature-list rows', () => {
  it('a sketch row takes its curves as the chain, in the order drawn', () => {
    const update = vi.fn();
    const item: ListItem = { kind: 'sketch', id: 's1', name: 'Sketch 1' };
    const r = offerRibFromList(doc, item, BODIES, update);
    expect(r.ok).toBe(true);
    expect(update).toHaveBeenCalledWith({ sketch: 's1', curves: ['e1', 'e2', 'e3', 'e4'] });
    expect(r.message).toBe('The curves of Sketch 1 are the chain: 4 curves, in the order drawn.');
  });

  it('a body row is the body the rib joins', () => {
    const update = vi.fn();
    const r = offerRibFromList(doc, { kind: 'feature', id: 'f1', name: 'Block' }, BODIES, update);
    expect(r.ok).toBe(true);
    expect(update).toHaveBeenCalledWith({ target: 'f1' });
  });

  it('a plane row is refused in words and nothing is changed', () => {
    const update = vi.fn();
    const r = offerRibFromList(doc, { kind: 'plane', id: 'plane-xy', name: 'XY plane' }, BODIES, update);
    expect(r.ok).toBe(false);
    expect(r.message).toBe('XY plane does not fill a field in a rib. Pick a sketch for the curves, or a body to join.');
    expect(update).not.toHaveBeenCalled();
  });

  it('a feature that is neither a body nor a sketch is refused', () => {
    const update = vi.fn();
    const r = offerRibFromList(doc, { kind: 'feature', id: 'r1', name: 'Top plane' }, BODIES, update);
    expect(r.ok).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('surface: feature-list rows', () => {
  it('a sketch row takes its curves as the chain', () => {
    const update = vi.fn();
    const r = offerSurfaceFromList(doc, { kind: 'sketch', id: 's1', name: 'Sketch 1' }, update);
    expect(r.ok).toBe(true);
    expect(update).toHaveBeenCalledWith({ sketch: 's1', curves: ['e1', 'e2', 'e3', 'e4'] });
  });

  it('a sketch with no curves to use is refused in words', () => {
    const update = vi.fn();
    const empty = { ...doc, features: doc.features.map((f) => (f.id === 's1' && f.kind === 'sketch' ? { ...f, entities: f.entities.filter((e) => e.kind === 'point') } : f)) };
    const r = offerSurfaceFromList(empty, { kind: 'sketch', id: 's1', name: 'Sketch 1' }, update);
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Sketch 1 has no lines, arcs or splines to use. Draw the curves in a sketch.');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('draft: feature-list rows', () => {
  it('an origin plane row is the neutral plane', () => {
    const update = vi.fn();
    const r = offerTiltFromList(doc, { kind: 'plane', id: 'plane-xz', name: 'XZ plane' }, update);
    expect(r.ok).toBe(true);
    expect(update).toHaveBeenCalledWith({ neutral: { kind: 'origin', plane: 'XZ' } });
  });

  it('a reference plane row is the neutral plane, by its feature', () => {
    const update = vi.fn();
    const r = offerTiltFromList(doc, { kind: 'feature', id: 'r1', name: 'Top plane' }, update);
    expect(r.ok).toBe(true);
    expect(update).toHaveBeenCalledWith({ neutral: { kind: 'referencePlane', featureId: 'r1' } });
  });

  it('a sketch row is refused: the faces are picked in the viewport', () => {
    const update = vi.fn();
    const r = offerTiltFromList(doc, { kind: 'sketch', id: 's1', name: 'Sketch 1' }, update);
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Faces are picked in the viewport. The list cannot fill them.');
    expect(update).not.toHaveBeenCalled();
  });
});

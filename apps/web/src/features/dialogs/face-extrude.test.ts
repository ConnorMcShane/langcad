import { describe, expect, it } from 'vitest';
import type { ModelDocument } from '@cad/document';
import type { ExtrudeDraft } from '../../modelling/feature-forms';
import { faceBodyOf, withFaceDefaults, type UserChoices } from './face-extrude';

const BODY = 'extrude_block';
const NONE: UserChoices = { operation: false, target: false, flip: false };

function docWith(plane: 'face' | 'origin'): ModelDocument {
  const sketch =
    plane === 'face'
      ? { id: 'sk_top', name: 'Sketch 2', kind: 'sketch', plane: { kind: 'face', target: BODY, face: { key: 'top' } } }
      : { id: 'sk_xy', name: 'Sketch 1', kind: 'sketch', plane: { kind: 'origin', origin: 'xy' } };
  return { features: [{ id: BODY, name: 'Block', kind: 'extrude' }, sketch] } as unknown as ModelDocument;
}

function draft(sketchId: string, over: Partial<ExtrudeDraft> = {}): ExtrudeDraft {
  return {
    kind: 'extrude',
    name: 'Extrude 2',
    profiles: [{ sketchId, regionKey: 'r1' } as unknown as ExtrudeDraft['profiles'][number]],
    direction: 'oneSide',
    flip: false,
    extent: 'blind',
    distance: '5 mm',
    distance2: '0 mm',
    offset: '',
    operation: 'newBody',
    target: '',
    ...over,
  };
}

describe('faceBodyOf', () => {
  it('is the body the face sketch lies on', () => {
    expect(faceBodyOf(docWith('face'), draft('sk_top'))).toBe(BODY);
  });
  it('is null for a sketch on an origin plane', () => {
    expect(faceBodyOf(docWith('origin'), draft('sk_xy'))).toBeNull();
  });
});

describe('withFaceDefaults', () => {
  it('starts a face extrude as a Join on the face body, pointing out of the solid', () => {
    const out = withFaceDefaults(draft('sk_top'), docWith('face'), NONE, false);
    expect(out.operation).toBe('join');
    expect(out.target).toBe(BODY);
    expect(out.flip).toBe(false);
  });

  it('switches to Cut when the direction is reversed into the body', () => {
    const out = withFaceDefaults(draft('sk_top', { flip: true }), docWith('face'), { ...NONE, flip: true }, true);
    expect(out.operation).toBe('cut');
    expect(out.target).toBe(BODY);
    expect(out.flip).toBe(true);
  });

  it('goes back to Join when the reversal is undone', () => {
    const out = withFaceDefaults(draft('sk_top', { flip: false, operation: 'cut', target: BODY }), docWith('face'), { ...NONE, flip: true }, true);
    expect(out.operation).toBe('join');
    expect(out.flip).toBe(false);
  });

  it('leaves an operation the user chose by hand alone, and its direction follows the operation', () => {
    const chosen = draft('sk_top', { operation: 'newBody', target: '' });
    const out = withFaceDefaults(chosen, docWith('face'), { ...NONE, operation: true, target: true }, true);
    expect(out.operation).toBe('newBody');
    expect(out.target).toBe('');
    expect(out.flip).toBe(false);
  });

  it('a Cut chosen by hand puts the direction into the body and onto the face body', () => {
    const out = withFaceDefaults(draft('sk_top', { operation: 'cut' }), docWith('face'), { ...NONE, operation: true }, false);
    expect(out.operation).toBe('cut');
    expect(out.target).toBe(BODY);
    expect(out.flip).toBe(true);
  });

  it('keeps the dialog defaults for a sketch on an origin plane', () => {
    const d = draft('sk_xy');
    expect(withFaceDefaults(d, docWith('origin'), NONE, false)).toBe(d);
  });
});

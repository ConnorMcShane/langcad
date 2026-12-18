// P7-02: the helix form's draft, its sizes and hand, its end radius, and its build. A helix makes no body.
import { describe, expect, it } from 'vitest';
import { emptyDocument, type HelixFeature, type ModelDocument } from '@cad/document';
import type { BuildContext } from './feature-forms';
import { buildHelix, defaultHelixDraft, draftFromHelix, type HelixDraft } from './helix-forms';

const ctx = (doc: ModelDocument = emptyDocument()): BuildContext => ({ doc, featureId: 'hel1', env: new Map(), refOf: () => undefined });

describe('buildHelix', () => {
  it('builds a right-hand cylinder about Z at radius 10 mm, pitch 4 mm, for 3 turns', () => {
    const r = buildHelix(defaultHelixDraft('Spring'), ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature).toMatchObject({
      kind: 'helix',
      name: 'Spring',
      start: { kind: 'radius', radius: { expr: '10 mm' }, axis: { kind: 'originAxis', axis: 'Z' } },
      pitch: { expr: '4 mm' },
      size: { kind: 'turns', turns: { expr: '3' } },
      hand: 'right',
    });
    expect(r.feature.endRadius).toBeUndefined();
  });

  it('refuses a zero pitch, and zero turns, each under its own field', () => {
    const pitch = buildHelix({ ...defaultHelixDraft('S'), pitch: '0 mm' }, ctx());
    expect(pitch.ok).toBe(false);
    if (!pitch.ok) expect(pitch.errors.pitch).toMatch(/greater than 0/);
    const turns = buildHelix({ ...defaultHelixDraft('S'), size: '0' }, ctx());
    expect(turns.ok).toBe(false);
    if (!turns.ok) expect(turns.errors.turns).toMatch(/greater than 0/);
  });

  it('takes a height instead of turns, a left hand, and a conical end radius', () => {
    const r = buildHelix({ ...defaultHelixDraft('S'), sizeKind: 'height', size: '12 mm', hand: 'left', conical: true, endRadius: '6 mm' }, ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature).toMatchObject({ hand: 'left', size: { kind: 'height', height: { expr: '12 mm' } }, endRadius: { expr: '6 mm' } });
  });

  it('keeps a stored helix that starts on a circular edge, when it is edited', () => {
    const edge = { kind: 'edge', feature: 'body', key: 'c1' } as unknown as HelixFeature['start'] extends { edge: infer E } ? E : never;
    const stored: HelixFeature = { id: 'hel1', name: 'Coil', kind: 'helix', suppressed: false, start: { kind: 'circularEdge', edge }, pitch: { expr: '2 mm' }, size: { kind: 'turns', turns: { expr: '5' } }, hand: 'right' };
    const draft: HelixDraft = draftFromHelix(stored);
    expect(draft.startEdge).toBe(edge);
    const r = buildHelix(draft, ctx());
    expect(r.ok && r.feature.start).toEqual({ kind: 'circularEdge', edge });
  });
});

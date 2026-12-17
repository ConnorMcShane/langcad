// The Thread dialog's draft (P7-03): the proposed clearance, the fit with its one-click size, the build, and the stored feature
// it reads back. Hand values: M6x1 is a 6 mm rod, or a 4.917 mm bore plus the clearance (6 - 1.08253 = 4.91747 mm).
import { describe, expect, it } from 'vitest';
import type { ModelDocument, TopoRef, ThreadFeature } from '@cad/document';
import { buildThread, clearanceNote, defaultThreadDraft, draftFromThread, fitProblem, proposedClearance, threadSummary, type ThreadDraft } from './thread-forms';
import { isoMetricThread } from '@cad/document';
import type { BuildContext, Pick } from './feature-forms';

const doc = { parameters: [], features: [], bodies: [] } as unknown as ModelDocument;
const rodSide: TopoRef = { featureId: 'rod', type: 'face', key: 'rod/lat:srr', fingerprint: { type: 'face', geom: 'cylinder', centroid: [0, 0, 6], axis: [0, 0, -1], radius: 3, location: [0, 0, 0] }, cardinality: 'one' };
const topFace: TopoRef = { featureId: 'rod', type: 'face', key: 'rod/cap:top', fingerprint: { type: 'face', geom: 'plane', centroid: [0, 0, 12], axis: [0, 0, 1] }, cardinality: 'one' };
// The hole is in the rod's body: a thread on it takes its body from the hole.
const holeDoc = { parameters: [], features: [{ id: 'hole', name: 'Bore', kind: 'hole', suppressed: false, target: 'rod', sketchId: 'hs', points: ['h1'], diameter: { expr: '5 mm' }, depth: { kind: 'through' } }], bodies: [] } as unknown as ModelDocument;
const ctx = (ref: TopoRef | undefined = rodSide, d: ModelDocument = doc): BuildContext => ({ doc: d, featureId: 'th', env: new Map() as BuildContext['env'], refOf: () => ref });
const pick: Pick = { bodyId: 'rod', index: 1, key: 'rod/lat:srr' };
const draft = (over: Partial<ThreadDraft> = {}): ThreadDraft => ({ ...defaultThreadDraft('Thread 1', 'rod'), subject: { kind: 'face', face: rodSide }, ...over });

describe('thread draft: the clearance proposed for a representation', () => {
  it('drawn has none; real proposes 0.2 mm, or 0.15 mm up to M4, and says why in words', () => {
    expect(proposedClearance('drawn', 6)).toBe('0 mm');
    expect(proposedClearance('real', 6)).toBe('0.2 mm');
    expect(proposedClearance('real', 3)).toBe('0.15 mm');
    expect(proposedClearance('real', 4)).toBe('0.15 mm');
    expect(clearanceNote('real', '0.2 mm')).toContain('makes the bolt thinner by 0.2 mm in diameter and the nut wider by 0.2 mm');
    expect(clearanceNote('real', '0 mm')).toContain('would touch');
    expect(clearanceNote('drawn', '0 mm')).toContain('not used');
  });
});

describe('thread draft: the fit and the one-click size', () => {
  it('a 5 mm rod for M6 is refused in words, and M5 is the one-click size that fits', () => {
    const size = isoMetricThread('M6')!;
    const p = fitProblem(size, 5, 'external', 0);
    expect(p?.message).toBe('The rod is 5 mm across, but M6 needs 6 mm. M5 fits this rod.');
    expect(p?.take?.designation).toBe('M5');
  });

  it('a 5 mm bore (the tap drill) for M6 needs the minor diameter 4.917 mm and no size fits it', () => {
    const p = fitProblem(isoMetricThread('M6')!, 5, 'internal', 0);
    expect(p?.message).toBe('The hole is 5 mm across, but M6 needs 4.917 mm (the minor diameter plus 0 mm clearance). No size in the table fits it.');
    expect(p?.take).toBeUndefined();
  });

  it('a 6 mm rod fits M6 exactly, and a 4.917 mm bore with 0.2 mm clearance fits when it is 5.117 mm', () => {
    expect(fitProblem(isoMetricThread('M6')!, 6, 'external', 0)).toBeNull();
    expect(fitProblem(isoMetricThread('M6')!, 5.117, 'internal', 0.2)).toBeNull();
  });
});

describe('thread draft: build', () => {
  it('a face picked in the view is a rod: external, pitch 1 mm, drawn, no clearance', () => {
    const r = buildThread(draft(), ctx(), pick);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const f = r.feature as ThreadFeature;
      expect(f).toMatchObject({ kind: 'thread', threadType: 'external', size: 'M6', representation: 'drawn', hand: 'right' });
      expect(f.pitch).toEqual({ expr: '1 mm' });
      expect(f.clearance).toEqual({ expr: '0 mm' });
      expect(f.length).toEqual({ kind: 'length', value: { expr: '12 mm' } });
    }
  });

  it('a rod of 5 mm is refused, and the message names M5 as the fitting size', () => {
    const small: TopoRef = { ...rodSide, fingerprint: { ...rodSide.fingerprint, radius: 2.5 } };
    const r = buildThread(draft(), ctx(small), pick);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.size).toContain('M5 fits this rod');
  });

  it('a flat face is refused in words: the thread needs a round face', () => {
    const r = buildThread(draft({ subject: { kind: 'face', face: topFace } }), ctx(topFace), pick);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.subject).toBe('That face is not round. Pick a round face of the rod, or a hole.');
  });

  it('full length is for a hole: a rod with full is refused', () => {
    const r = buildThread(draft({ full: true }), ctx(), pick);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBe('Full length is for a hole. Give the rod a length.');
  });

  it('a hole is internal, and full gives the whole hole; its body is the hole\'s; its diameter must fit the size', () => {
    const hole = draft({ subject: { kind: 'hole', featureId: 'hole', point: 'h1' }, full: true, clearance: '0.2 mm', representation: 'real' });
    const ok = buildThread(hole, ctx(undefined, holeDoc), undefined, 5.117);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.feature).toMatchObject({ target: 'rod', threadType: 'internal', length: { kind: 'full' }, representation: 'real', clearance: { expr: '0.2 mm' } });
    const bad = buildThread(hole, ctx(undefined, holeDoc), undefined, 5);
    expect(bad.ok).toBe(false);
  });

  it('a stored thread reads back to the same draft, and the result says what it does', () => {
    const r = buildThread(draft({ representation: 'real', clearance: '0.2 mm', length: '8 mm', hand: 'left' }), ctx(), pick);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const back = draftFromThread(r.feature as ThreadFeature);
    expect(back).toMatchObject({ size: 'M6', length: '8 mm', hand: 'left', clearance: '0.2 mm', representation: 'real', full: false });
    expect(threadSummary(back, 'Rod')).toBe('Cut M6 an external thread on Rod, 8 mm, left-handed.');
  });
});

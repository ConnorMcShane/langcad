import { describe, expect, it } from 'vitest';
import { emptyDocument, type ModelDocument, type PatternFeature } from '@cad/document';
import type { BuildContext } from './feature-forms';
import {
  axisChoiceOf,
  axisPickOf,
  buildMirror,
  buildPattern,
  defaultMirrorDraft,
  defaultPatternDraft,
  draftFromMirror,
  draftFromPattern,
  isRepeatable,
  mirrorFieldOf,
  patternFieldOf,
  planeChoiceOf,
  seedIdsOf,
  type AxisPick,
  type MirrorDraft,
  type PatternDraft,
} from './pattern-forms';

const ctx = (doc: ModelDocument = emptyDocument()): BuildContext => ({ doc, featureId: 'pat1', env: new Map(), refOf: () => undefined });
const edgePick: AxisPick = { bodyId: 'blk', index: 2, key: 'e2', topo: 'edge', shape: 'line' };
const cylPick: AxisPick = { bodyId: 'blk', index: 4, key: 'f4', topo: 'face', shape: 'cylinder' };
const flatPick: AxisPick = { bodyId: 'blk', index: 0, key: 'f0', topo: 'face', shape: 'plane' };

function linear(patch: Partial<PatternDraft> = {}): PatternDraft {
  return { ...defaultPatternDraft('Row', 'blk'), whole: false, seeds: ['h1'], count: '4', spacing: '12 mm', ...patch };
}

function circular(patch: Partial<PatternDraft> = {}): PatternDraft {
  return { ...linear(), method: 'circular', axisMode: 'origin', originAxis: 'Z', count: '6', fullCircle: true, ...patch };
}

function mirror(patch: Partial<MirrorDraft> = {}): MirrorDraft {
  return { ...defaultMirrorDraft('Mirror', 'blk'), whole: false, seeds: ['h1'], ...patch };
}

describe('defaults', () => {
  it('starts linear with three copies at 10 mm, and a full turn for circular', () => {
    expect(defaultPatternDraft('P', 'blk')).toMatchObject({ method: 'linear', count: '3', spacing: '10 mm', angle: '360 deg', fullCircle: true });
    expect(defaultMirrorDraft('M', 'blk')).toMatchObject({ planeMode: 'origin', originPlane: 'YZ', join: true });
  });
});

describe('buildPattern', () => {
  it('builds a linear pattern of the seed features along an origin axis', () => {
    const r = buildPattern(linear({ axisMode: 'origin', originAxis: 'X' }), ['h1'], axisChoiceOf(linear({ axisMode: 'origin', originAxis: 'X' }), undefined), ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature).toMatchObject({ kind: 'pattern', id: 'pat1', seedFeatureIds: ['h1'], target: 'blk', spec: { type: 'linear', axis: { kind: 'originAxis', axis: 'X' }, count: { expr: '4' }, spacing: { expr: '12 mm' } } });
  });

  it('builds a circular pattern of a full turn, and an angle when the full circle is off', () => {
    const full = buildPattern(circular(), ['h1'], { kind: 'origin', axis: 'Z' }, ctx());
    expect(full.ok && full.feature.spec).toMatchObject({ type: 'circular', count: { expr: '6' }, angle: { expr: '360 deg' } });
    const part = buildPattern(circular({ fullCircle: false, angle: '90 deg' }), ['h1'], { kind: 'origin', axis: 'Z' }, ctx());
    expect(part.ok && part.feature.spec).toMatchObject({ type: 'circular', angle: { expr: '90 deg' } });
  });

  it('takes a straight edge or a round face as the axis, and refuses a flat face', () => {
    const resolving = { ...ctx(), refOf: (p: { key: string }, kind: string) => ({ featureId: 'h1', type: kind, key: p.key }) as never };
    const edge = buildPattern(circular(), ['h1'], { kind: 'pick', pick: edgePick }, resolving);
    expect(edge.ok && edge.feature.spec).toMatchObject({ type: 'circular', axis: { kind: 'edge' } });
    const round = buildPattern(circular(), ['h1'], { kind: 'pick', pick: cylPick }, resolving);
    expect(round.ok && round.feature.spec).toMatchObject({ type: 'circular', axis: { kind: 'cylinder' } });
    const flat = buildPattern(circular(), ['h1'], { kind: 'pick', pick: flatPick }, resolving);
    expect(flat.ok === false && flat.errors.axis).toMatch(/flat/);
    const gone = buildPattern(circular(), ['h1'], { kind: 'pick', pick: edgePick }, ctx());
    expect(gone.ok === false && gone.errors.axis).toMatch(/no longer on the model/);
  });

  it('asks for an axis when none is picked, and for seeds unless the whole part is chosen', () => {
    const none = buildPattern(linear(), ['h1'], { kind: 'none' }, ctx());
    expect(none.ok === false && none.errors.axis).toMatch(/Choose a direction/);
    const noSeeds = buildPattern(linear(), [], { kind: 'origin', axis: 'X' }, ctx());
    expect(noSeeds.ok === false && noSeeds.errors.features).toMatch(/Choose the features/);
    const whole = buildPattern(linear({ whole: true }), [], { kind: 'origin', axis: 'X' }, ctx());
    expect(whole.ok && whole.feature.seedFeatureIds).toEqual([]);
  });

  it('refuses a count below two, a count that is not whole, and a spacing that is not a length', () => {
    const axis = { kind: 'origin', axis: 'X' } as const;
    const one = buildPattern(linear({ count: '1' }), ['h1'], axis, ctx());
    expect(one.ok === false && one.errors.count).toMatch(/2 or more/);
    const half = buildPattern(linear({ count: '2.5' }), ['h1'], axis, ctx());
    expect(half.ok === false && half.errors.count).toMatch(/whole number/);
    const bad = buildPattern(linear({ spacing: 'banana' }), ['h1'], axis, ctx());
    expect(bad.ok === false && bad.errors.spacing).toBeTruthy();
  });

  it('refuses an angle above a full turn', () => {
    const r = buildPattern(circular({ fullCircle: false, angle: '400 deg' }), ['h1'], { kind: 'origin', axis: 'Z' }, ctx());
    expect(r.ok === false && r.errors.angle).toMatch(/360/);
  });
});

describe('buildMirror', () => {
  it('builds a mirror of the seeds in the YZ plane, joined by default', () => {
    const r = buildMirror(mirror(), ['h1'], { kind: 'origin', plane: 'YZ' }, ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.feature as PatternFeature).toMatchObject({ kind: 'pattern', seedFeatureIds: ['h1'], spec: { type: 'mirror', plane: { kind: 'origin', plane: 'YZ' }, join: true } });
  });

  it('keeps join off when asked, so the mirror makes a new part', () => {
    const r = buildMirror(mirror({ join: false }), ['h1'], { kind: 'origin', plane: 'XY' }, ctx());
    expect(r.ok && r.feature.spec).toMatchObject({ type: 'mirror', join: false });
  });

  it('refuses a plane that is not chosen, and a face that is not flat', () => {
    const none = buildMirror(mirror(), ['h1'], { kind: 'none' }, ctx());
    expect(none.ok === false && none.errors.plane).toMatch(/Choose the mirror plane/);
    const curved = buildMirror(mirror({ planeMode: 'face' }), ['h1'], { kind: 'face', pick: cylPick }, ctx());
    expect(curved.ok === false && curved.errors.plane).toMatch(/not flat/);
  });
});

describe('mapping and helpers', () => {
  it('places engine codes beside their fields', () => {
    expect(patternFieldOf('PATTERN_COUNT')).toBe('count');
    expect(patternFieldOf('PATTERN_SPACING')).toBe('spacing');
    expect(patternFieldOf('AXIS_LOST')).toBe('axis');
    expect(patternFieldOf('PATTERN_SEED_UNSUPPORTED')).toBe('features');
    expect(patternFieldOf('SOMETHING_ELSE')).toBeUndefined();
    expect(mirrorFieldOf('MIRROR_HOLE_NEW_BODY')).toBe('join');
    expect(mirrorFieldOf('MIRROR_PLANE')).toBe('plane');
  });

  it('turns a stored pattern back into a draft, and a mirror too', () => {
    const doc = emptyDocument();
    expect(doc).toBeTruthy();
    const linearFeature = buildPattern(linear({ axisMode: 'origin', originAxis: 'Y' }), ['h1'], { kind: 'origin', axis: 'Y' }, ctx());
    if (!linearFeature.ok) throw new Error('expected a feature');
    const back = draftFromPattern(linearFeature.feature, 'Row');
    expect(back).toMatchObject({ method: 'linear', originAxis: 'Y', seeds: ['h1'], count: '4', spacing: '12 mm', whole: false });
    const m = buildMirror(mirror({ planeMode: 'referencePlane', referenceId: 'ref1' }), ['h1'], { kind: 'referencePlane', featureId: 'ref1' }, ctx());
    if (!m.ok) throw new Error('expected a mirror');
    expect(draftFromMirror(m.feature, 'Mirror')).toMatchObject({ planeMode: 'referencePlane', referenceId: 'ref1', join: true });
    expect(draftFromPattern(m.feature, 'Mirror')).toBeNull();
  });

  it('repeats holes and the steps that make a solid, as the engine does', () => {
    expect(isRepeatable({ kind: 'hole' } as never)).toBe(true);
    expect(isRepeatable({ kind: 'extrude' } as never)).toBe(true);
    expect(isRepeatable({ kind: 'loft' } as never)).toBe(true);
    expect(isRepeatable({ kind: 'revolve' } as never)).toBe(true);
    expect(isRepeatable({ kind: 'sweep', path: { kind: 'sketch' } } as never)).toBe(true);
    expect(isRepeatable({ kind: 'sweep', path: { kind: 'edges' } } as never)).toBe(false);
    expect(isRepeatable({ kind: 'fillet' } as never)).toBe(false);
  });

  it('chooses the plane and the axis from the draft mode', () => {
    expect(planeChoiceOf(mirror({ planeMode: 'face' }), undefined)).toEqual({ kind: 'none' });
    expect(planeChoiceOf(mirror({ planeMode: 'face' }), flatPick)).toEqual({ kind: 'face', pick: flatPick });
    expect(axisChoiceOf(linear({ axisMode: 'pick' }), edgePick)).toEqual({ kind: 'pick', pick: edgePick });
    expect(axisChoiceOf(linear({ axisMode: 'pick' }), undefined)).toEqual({ kind: 'none' });
  });

  it('keeps each seed feature once, from the list and from the faces', () => {
    expect(seedIdsOf(['h1', 'e1'], ['h1', 'h2'])).toEqual(['h1', 'e1', 'h2']);
  });

  it('reads the geometry class of a pick', () => {
    expect(axisPickOf({ kind: 'face', bodyId: 'b', index: 1, key: 'k' }, 'cylinder')).toEqual({ bodyId: 'b', index: 1, key: 'k', topo: 'face', shape: 'cylinder' });
  });
});

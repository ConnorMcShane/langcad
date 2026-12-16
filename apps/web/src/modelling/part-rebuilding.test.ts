import { describe, expect, it } from 'vitest';
import type { ModellingState } from './modelling-controller';
import { partIsRebuilding } from './part-rebuilding';

function state(featureIds: string[], reported: string[], bodies: string[] = [], busy = false, kinds: Record<string, string> = {}): Pick<ModellingState, 'document' | 'features' | 'bodies' | 'busy'> {
  return {
    busy,
    bodies: Object.fromEntries(bodies.map((id) => [id, {}])) as unknown as ModellingState['bodies'],
    document: { features: featureIds.map((id) => ({ id, kind: kinds[id] ?? 'sketch' })) } as unknown as ModellingState['document'],
    features: Object.fromEntries(reported.map((id) => [id, { state: 'ok' }])) as unknown as ModellingState['features'],
  };
}

describe('partIsRebuilding', () => {
  it('is false for a part with no features: it is really empty', () => {
    expect(partIsRebuilding(state([], []))).toBe(false);
  });
  it('is true while the features of a saved part have not been reported yet', () => {
    expect(partIsRebuilding(state(['a', 'b', 'c'], []))).toBe(true);
    expect(partIsRebuilding(state(['a', 'b', 'c'], ['a']))).toBe(true);
  });
  it('is false once every feature has a reported state, even when none made a solid', () => {
    expect(partIsRebuilding(state(['sk1', 'sk2'], ['sk1', 'sk2']))).toBe(false);
  });
  it('stays true while the run has bodies that the view does not show yet', () => {
    expect(partIsRebuilding(state(['sk1', 'ext1'], ['sk1', 'ext1'], ['body1']), false)).toBe(true);
  });
  it('is false once the bodies are on screen', () => {
    expect(partIsRebuilding(state(['sk1', 'ext1'], ['sk1', 'ext1'], ['body1']), true)).toBe(false);
  });
  it('is false for a sketch-only part: no bodies, so it is known to be empty', () => {
    expect(partIsRebuilding(state(['sk1'], ['sk1']), false)).toBe(false);
  });
  it('stays true while a run is tessellating a solid that it has reported ok, before the bodies are shown', () => {
    expect(partIsRebuilding(state(['sk1', 'ext1'], ['sk1', 'ext1'], [], true, { ext1: 'extrude' }), false)).toBe(true);
  });
  it('is false for a sketch-only part, even while a run is in flight', () => {
    expect(partIsRebuilding(state(['sk1'], ['sk1'], [], true), false)).toBe(false);
  });
  it('is false when the run is done and no body was made: known to have none', () => {
    expect(partIsRebuilding(state(['sk1', 'ext1'], ['sk1', 'ext1'], [], false, { ext1: 'extrude' }), false)).toBe(false);
  });
});

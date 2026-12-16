import { describe, expect, it } from 'vitest';
import type { ModellingState } from './modelling-controller';
import { partIsRebuilding } from './part-rebuilding';

function state(featureIds: string[], reported: string[]): Pick<ModellingState, 'document' | 'features'> {
  return {
    document: { features: featureIds.map((id) => ({ id })) } as unknown as ModellingState['document'],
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
});

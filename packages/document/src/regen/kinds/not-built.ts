// The regeneration stubs of the P7-00 kinds. Each kind has its own file here; the feature mission for that kind replaces
// its file and nothing else. Until then the feature fails with NOT_BUILT_YET, and every feature after it is blocked, so the
// last valid model stays as it was.

import { fail, type FeatureFailure } from '../step-context';

export function notBuiltYet(label: string): FeatureFailure {
  return fail('NOT_BUILT_YET', `${label} is not built yet.`);
}

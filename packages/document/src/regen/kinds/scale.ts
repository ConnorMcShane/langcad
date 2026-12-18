// Scale (P8-00 kind `scale`). A stub: it fails with NOT_BUILT_YET, so the last valid model stays and every feature after it is
// blocked. The feature mission for this kind replaces this file and nothing else.
import type { ScaleFeature } from '../../schema/types';
import type { EvalContext, Outcome } from '../features';
import { notBuiltYet } from './not-built';

export async function evalScale(_f: ScaleFeature, _ctx: EvalContext): Promise<Outcome> {
  throw notBuiltYet('Scale');
}

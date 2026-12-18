// Rib (P8-00 kind `rib`). A stub: it fails with NOT_BUILT_YET, so the last valid model stays and every feature after it is
// blocked. The feature mission for this kind replaces this file and nothing else.
import type { RibFeature } from '../../schema/types';
import type { EvalContext, Outcome } from '../features';
import { notBuiltYet } from './not-built';

export async function evalRib(_f: RibFeature, _ctx: EvalContext): Promise<Outcome> {
  throw notBuiltYet('Rib');
}

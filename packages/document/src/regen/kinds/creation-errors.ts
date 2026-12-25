// Plain-words refusals for the creation kinds (sweep, loft, helix). A kernel failure keeps its kernel code and likely cause,
// and gets a plain sentence (kernel-words.ts) that names the feature. The kernel's own message is never shown.

import { isKernelFailure } from '../../contracts/kernel';
import { FeatureFailure } from '../step-context';
import { plainReason } from '../kernel-words';

/**
 * The refusal a creation kind gives for a kernel failure. `owner` is the feature's name as the user sees it ("sweep 2");
 * `what` is the feature kind in words ("The sweep", "The loft", "The helix").
 */
export function kernelWords(err: unknown, owner: string, what: string): unknown {
  if (!isKernelFailure(err)) return err;
  const cause = (err as { likelyCause?: unknown }).likelyCause;
  const message = `${what} "${owner}": ${plainReason((err as { reason?: unknown }).reason)}`;
  return new FeatureFailure({
    state: 'error',
    code: 'KERNEL_FAILED',
    kernelCode: err.code,
    message,
    ...(typeof cause === 'string' && cause.length > 0 ? { likelyCause: cause } : {}),
  });
}

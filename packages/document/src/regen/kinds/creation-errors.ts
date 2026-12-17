// Plain-words refusals for the creation kinds (sweep, loft, helix). A kernel failure keeps its kernel code and likely cause,
// and gets a sentence that names the feature and says what to change. Errors the kernel does not name come through with
// their own text. Nothing here guesses: an unknown reason is reported as the kernel said it.

import { isKernelFailure } from '../../contracts/kernel';
import { FeatureFailure } from '../features';

/** The sentence for each kernel reason a sweep, loft or helix can raise (packages/kernel/src/errors.ts). */
const REASON_WORDS: Readonly<Record<string, string>> = {
  SELF_INTERSECTING_PATH: 'the path crosses itself. A sweep needs a path that does not cross or fold back on itself and does not close on its own start.',
  BEND_TOO_TIGHT: 'the path bends more tightly than the profile is wide, so the sweep would fold over itself. Use a gentler bend, a smaller profile, or a round corner where the path turns.',
  OVERLAPPING_PROFILES: 'two profiles of the sweep touch or overlap, so they cannot be one solid. Move them apart, or sweep them as separate features.',
  SWEEP_FAILED: 'the sweep could not be built. Likely cause: the profile is not on the start of the path, or it lies along the path, not across it.',
  LOFT_FAILED: 'the loft could not be built. Likely cause: the sections are too different in shape or position, or a section crosses itself.',
  THREAD_FAILED: 'the thread could not be built.',
};

/**
 * The refusal a creation kind gives for a kernel failure. `owner` is the feature's name as the user sees it ("sweep 2");
 * `what` is the feature kind in words ("The sweep", "The loft", "The helix").
 */
export function kernelWords(err: unknown, owner: string, what: string): unknown {
  if (!isKernelFailure(err)) return err;
  const reason = (err as { reason?: unknown }).reason;
  const known = typeof reason === 'string' ? REASON_WORDS[reason] : undefined;
  const cause = (err as { likelyCause?: unknown }).likelyCause;
  const tail = known ?? (err.message ? err.message.replace(/\.?$/, '.') : 'the kernel stopped without a reason.');
  const message = `${what} "${owner}": ${tail}`;
  return new FeatureFailure({
    state: 'error',
    code: 'KERNEL_FAILED',
    kernelCode: err.code,
    message,
    ...(typeof cause === 'string' && cause.length > 0 ? { likelyCause: cause } : {}),
  });
}

// When macOS writes memory to the swap file all the time, the computer slows down and the disk wears. This decides when that is too much.
// The size of the swap file is no measure: macOS puts idle programs there once, which does no harm.

export interface SwapSample {
  /** Milliseconds. */
  readonly at: number;
  /** Written to the swap file since the computer started. */
  readonly swapoutMB: number;
}

export interface SwapLimits {
  /** MB a second written to the swap file, all through a minute. */
  readonly maxSwapRate: number;
  /** MB written to the swap file within an hour. */
  readonly maxSwapHourMB: number;
}

export const SWAP_LIMITS: SwapLimits = { maxSwapRate: 10, maxSwapHourMB: 8000 };

const HOUR = 3_600_000;

/** The MB written to the swap file between two times, or null when the samples do not go back that far. */
function swappedOut(samples: readonly SwapSample[], from: number, to: number): number | null {
  if (samples[0]!.at > from) return null;
  const upTo = (at: number): number => samples.findLast((s) => s.at <= at)!.swapoutMB;
  return upTo(to) - upTo(from);
}

/** Why there is too much swapping, or null. Every third of the last minute must be over the rate, so one burst is no reason to stop. */
export function tooMuchSwapping(samples: readonly SwapSample[], limits: SwapLimits = SWAP_LIMITS): string | null {
  const first = samples[0];
  const end = samples.at(-1)?.at;
  if (!first || end === undefined) return null;
  if ([60, 40, 20].every((s) => (swappedOut(samples, end - s * 1000, end - (s - 20) * 1000) ?? 0) > limits.maxSwapRate * 20)) return `more than ${limits.maxSwapRate} MB a second went to the swap file for a minute`;
  if ((swappedOut(samples, Math.max(first.at, end - HOUR), end) ?? 0) > limits.maxSwapHourMB) return `more than ${limits.maxSwapHourMB} MB went to the swap file within an hour`;
  return null;
}

/** Drops what is older than an hour, but keeps one sample from before it to count from. */
export function forgetOld(samples: SwapSample[]): void {
  const from = (samples.at(-1)?.at ?? 0) - HOUR;
  while (samples.length > 1 && samples[1]!.at <= from) samples.shift();
}

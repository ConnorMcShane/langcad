// Timers behind an interface, so the autosave controller is tested with a fake clock.

export type TimerId = unknown;

export interface Clock {
  /** Milliseconds since an arbitrary origin. Monotonic within a session. */
  now(): number;
  setTimer(callback: () => void, ms: number): TimerId;
  clearTimer(id: TimerId): void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimer: (callback, ms) => setTimeout(callback, ms),
  clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

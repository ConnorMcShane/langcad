import { describe, expect, it, vi } from 'vitest';
import { ResourceTracker } from './resource-tracker';

describe('ResourceTracker', () => {
  it('disposes every tracked resource exactly once and empties itself', () => {
    const tracker = new ResourceTracker();
    const a = { dispose: vi.fn() };
    const b = { dispose: vi.fn() };
    tracker.track(a);
    tracker.track(b);
    expect(tracker.size).toBe(2);

    tracker.disposeAll();
    expect(a.dispose).toHaveBeenCalledTimes(1);
    expect(b.dispose).toHaveBeenCalledTimes(1);
    expect(tracker.size).toBe(0);
  });

  it('does not dispose the same object twice when tracked twice', () => {
    const tracker = new ResourceTracker();
    const a = { dispose: vi.fn() };
    tracker.track(a);
    tracker.track(a);
    tracker.disposeAll();
    expect(a.dispose).toHaveBeenCalledTimes(1);
  });

  it('returns the tracked object so creation and tracking can be one expression', () => {
    const tracker = new ResourceTracker();
    const item = { dispose: () => undefined };
    expect(tracker.track(item)).toBe(item);
  });

  it('is safe to call disposeAll repeatedly', () => {
    const tracker = new ResourceTracker();
    tracker.track({ dispose: () => undefined });
    tracker.disposeAll();
    expect(() => tracker.disposeAll()).not.toThrow();
  });
});

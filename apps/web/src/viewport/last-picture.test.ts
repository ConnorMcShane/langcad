import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import type { ModellingState } from '../modelling/modelling-types';
import { KEPT, keepPicture, pictureOf, watchLongBuilds } from './last-picture';

const image = (text: string): Blob => new Blob([text]);

describe('the last picture of a design', () => {
  it('is found by the exact text of the design', async () => {
    await keepPicture('model("a")', image('one'));
    expect(await pictureOf('model("a")')).toBeDefined();
    expect(await pictureOf('model("a") ')).toBeUndefined();
  });
  it('makes room: only the newest are kept', async () => {
    const now = vi.spyOn(Date, 'now');
    for (let i = 0; i <= KEPT; i++) { now.mockReturnValue(1e13 + i); await keepPicture(`p${i}`, image('x')); }
    now.mockRestore();
    expect(await pictureOf('p0')).toBeUndefined();
    expect(await pictureOf('p1')).toBeDefined();
    expect(await pictureOf(`p${KEPT}`)).toBeDefined();
  });
});

describe('a picture is taken', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const start = () => {
    const store = createStore<ModellingState>()(() => ({ busy: false, busySince: null, status: 'ok', preview: null, bodies: { b: {} } }) as unknown as ModellingState);
    const take = vi.fn();
    const stop = watchLongBuilds(store, take);
    const build = (ms: number, end: Partial<ModellingState> = {}): void => {
      store.setState({ busy: true, busySince: Date.now() });
      vi.advanceTimersByTime(ms);
      store.setState({ busy: false, busySince: null, ...end });
    };
    return { take, stop, build };
  };
  it('after a long build, once the view is at rest', () => {
    const { take, build } = start();
    build(5000);
    expect(take).not.toHaveBeenCalled();
    build(100);
    vi.advanceTimersByTime(3000);
    expect(take).toHaveBeenCalledTimes(1);
  });
  it('but not after a short one, a failed one, or when the view is gone', () => {
    const { take, stop, build } = start();
    build(300);
    vi.advanceTimersByTime(3000);
    build(5000, { status: 'failed' });
    vi.advanceTimersByTime(3000);
    build(5000, { status: 'ok' });
    stop();
    vi.advanceTimersByTime(3000);
    expect(take).not.toHaveBeenCalled();
  });
});

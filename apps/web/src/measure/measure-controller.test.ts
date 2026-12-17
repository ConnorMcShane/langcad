// The Measure controller, with the modelling runtime and the workspace mocked: the picks, the kernel's readings and the
// shortest distance, and the rule that a late answer never replaces a newer pick.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const state = {
    mode: { kind: 'part' as 'part' | 'sketch' },
    bodies: [] as { bodyId: string; token: string; name: string; sessionId: string }[],
    measure: (async () => ({ kind: 'vertex', point: [0, 0, 0] })) as (token: string, kind: string, index: number) => Promise<unknown>,
    distance: (async () => 0) as (...args: unknown[]) => Promise<number>,
    listeners: [] as ((s: unknown, prev: unknown) => void)[],
    rightPanel: { tab: 'assistant' as 'assistant' | 'properties', collapsed: false },
    wsListeners: [] as ((s: unknown, prev: unknown) => void)[],
  };
  return state;
});

vi.mock('../modelling/runtime', () => ({
  modelling: {
    builtModel: () => ({
      bodies: fake.bodies,
      kernel: {
        measure: (token: string, kind: string, index: number) => fake.measure(token, kind, index),
        distance: (...args: unknown[]) => fake.distance(...args),
      },
    }),
    store: {
      subscribe: (fn: (s: unknown, prev: unknown) => void) => {
        fake.listeners.push(fn);
        return () => undefined;
      },
    },
  },
}));
vi.mock('../state/workspace-store', () => {
  const ws = {
    getState: () => ({
      mode: fake.mode,
      rightPanel: fake.rightPanel,
      setPanelCollapsed: (side: string, collapsed: boolean) => {
        if (side === 'right') fake.rightPanel.collapsed = collapsed;
      },
      setRightTab: (tab: 'assistant' | 'properties') => {
        const prev = { rightPanel: { ...fake.rightPanel } };
        fake.rightPanel.tab = tab;
        fake.wsListeners.forEach((fn) => fn({ rightPanel: { ...fake.rightPanel } }, prev));
      },
    }),
    subscribe: (fn: (s: unknown, prev: unknown) => void) => {
      fake.wsListeners.push(fn);
      return () => undefined;
    },
  };
  return { workspaceStore: ws };
});

import { addMeasurePick, clearPicks, installMeasureKeys, installMeasureWatch, stopMeasure, toggleMeasure } from './measure-controller';
import { measureStore, INITIAL_MEASURE } from './measure-store';

/** A promise the test resolves by hand, to answer the kernel late. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

const plane = (z: number) => ({ kind: 'face', area: 2400, surface: { kind: 'plane' }, centre: [0, 0, z], normal: [0, 0, 1] });

beforeEach(() => {
  measureStore.setState(INITIAL_MEASURE);
  fake.mode = { kind: 'part' };
  fake.bodies = [
    { bodyId: 'b1', token: 't1', name: 'Extrude 1', sessionId: 's1' },
    { bodyId: 'b2', token: 't2', name: 'Extrude 2', sessionId: 's1' },
  ];
  fake.measure = async () => plane(10);
  fake.distance = async () => 0;
  fake.rightPanel = { tab: 'assistant', collapsed: false };
  fake.wsListeners = [];
});

describe('toggling and leaving', () => {
  it('Measure turns on only in part modelling; in a sketch it does nothing', () => {
    fake.mode = { kind: 'sketch' };
    toggleMeasure();
    expect(measureStore.getState().active).toBe(false);
    fake.mode = { kind: 'part' };
    toggleMeasure();
    expect(measureStore.getState().active).toBe(true);
    toggleMeasure();
    expect(measureStore.getState().active).toBe(false);
  });

  it('Escape leaves Measure and forgets the picks', async () => {
    const handlers: ((e: { key: string }) => void)[] = [];
    const target = { addEventListener: (_t: string, fn: (e: { key: string }) => void) => handlers.push(fn), removeEventListener: () => undefined } as unknown as Window;
    const dispose = installMeasureKeys(target);
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    await flush();
    handlers.forEach((h) => h({ key: 'Escape' }));
    expect(measureStore.getState().active).toBe(false);
    expect(measureStore.getState().picks).toEqual([]);
    dispose();
  });

  it('a change to the part clears the picks', async () => {
    const off = installMeasureWatch();
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    await flush();
    expect(measureStore.getState().picks).toHaveLength(1);
    fake.listeners.forEach((fn) => fn({ bodies: [], document: {} }, { bodies: [], document: null }));
    expect(measureStore.getState().picks).toEqual([]);
    off();
  });
});

describe('the right panel while Measure is on', () => {
  /** The user picks a tab, as a click on the tab does (not Measure). */
  const userTab = (tab: 'assistant' | 'properties') => {
    const prev = { rightPanel: { ...fake.rightPanel } };
    fake.rightPanel.tab = tab;
    fake.wsListeners.forEach((fn) => fn({ rightPanel: { ...fake.rightPanel } }, prev));
  };

  it('starting Measure opens a folded panel and shows Properties; stopping returns to the tab before', () => {
    fake.rightPanel = { tab: 'assistant', collapsed: true };
    toggleMeasure();
    expect(fake.rightPanel).toEqual({ tab: 'properties', collapsed: false });
    stopMeasure();
    expect(fake.rightPanel.tab).toBe('assistant');
  });

  it('stopping does not change the tab when the user chose another tab while Measure was on', () => {
    toggleMeasure();
    expect(fake.rightPanel.tab).toBe('properties');
    userTab('assistant');
    stopMeasure();
    expect(fake.rightPanel.tab).toBe('assistant');
  });

  it('stopping leaves the tab alone when the user moved to Assistant and back to Properties', () => {
    toggleMeasure();
    userTab('assistant');
    userTab('properties');
    stopMeasure();
    expect(fake.rightPanel.tab).toBe('properties');
  });
});

describe('readings and the relation', () => {
  it('the shortest distance from the kernel is shown with the two picks, and the relation waits for it', async () => {
    const dist = deferred<number>();
    fake.distance = () => dist.promise;
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    addMeasurePick({ kind: 'face', bodyId: 'b2', index: 1 });
    await flush();
    expect(measureStore.getState().relation).toBeNull();
    dist.resolve(7);
    await flush();
    const rel = measureStore.getState().relation!;
    expect(rel.readouts.find((r) => r.label === 'Shortest distance')?.value).toBe(7);
  });

  it('a kernel refusal of the distance is said, and the picks stay', async () => {
    fake.distance = async () => {
      throw new Error('no distance here');
    };
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    addMeasurePick({ kind: 'face', bodyId: 'b2', index: 1 });
    await flush();
    await flush();
    expect(measureStore.getState().relationMessage).toBe('no distance here');
    expect(measureStore.getState().picks).toHaveLength(2);
  });

  it('two bodies in different kernel sessions are not measured together', async () => {
    fake.bodies[1] = { ...fake.bodies[1]!, sessionId: 's2' };
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    addMeasurePick({ kind: 'face', bodyId: 'b2', index: 1 });
    await flush();
    await flush();
    expect(measureStore.getState().relationMessage).toBe('These two bodies cannot be measured together yet.');
    // The geometry still gives its rows (here the two parallel faces); only the kernel's shortest distance is missing.
    const rel = measureStore.getState().relation;
    expect(rel?.readouts.map((r) => r.label)).toEqual(['Between parallel faces']);
  });
});

describe('a late answer never replaces a newer pick', () => {
  it('a reading that arrives after a third pick started again is dropped', async () => {
    const late = deferred<unknown>();
    let calls = 0;
    fake.measure = () => {
      calls++;
      return calls === 1 ? late.promise : Promise.resolve(plane(5));
    };
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    addMeasurePick({ kind: 'face', bodyId: 'b2', index: 1 });
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 2 });
    await flush();
    late.resolve(plane(99));
    await flush();
    const picks = measureStore.getState().picks;
    expect(picks).toHaveLength(1);
    expect(picks[0]?.index).toBe(2);
    expect(picks[0]?.status).toBe('ready');
    expect(picks[0]?.geometry).toEqual(plane(5));
  });

  it('a shortest distance that arrives after the picks were cleared does not set a relation', async () => {
    const dist = deferred<number>();
    fake.distance = () => dist.promise;
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    addMeasurePick({ kind: 'face', bodyId: 'b2', index: 1 });
    await flush();
    clearPicks();
    dist.resolve(3);
    await flush();
    expect(measureStore.getState().relation).toBeNull();
    expect(measureStore.getState().picks).toEqual([]);
  });

  it('a distance for an old pair does not replace the relation of a new pair', async () => {
    const oldDist = deferred<number>();
    let n = 0;
    fake.distance = () => (++n === 1 ? oldDist.promise : Promise.resolve(50));
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    addMeasurePick({ kind: 'face', bodyId: 'b2', index: 1 });
    await flush();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 3 });
    addMeasurePick({ kind: 'face', bodyId: 'b2', index: 4 });
    await flush();
    await flush();
    oldDist.resolve(3);
    await flush();
    const rel = measureStore.getState().relation!;
    expect(rel.readouts.find((r) => r.label === 'Shortest distance')?.value).toBe(50);
  });

  it('stopping while a reading is in flight leaves nothing behind', async () => {
    const late = deferred<unknown>();
    fake.measure = () => late.promise;
    toggleMeasure();
    addMeasurePick({ kind: 'face', bodyId: 'b1', index: 0 });
    stopMeasure();
    late.resolve(plane(1));
    await flush();
    expect(measureStore.getState()).toEqual(INITIAL_MEASURE);
  });
});

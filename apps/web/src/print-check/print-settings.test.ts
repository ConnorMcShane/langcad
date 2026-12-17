// P7-05: the printer and limits are browser settings. They are stored under their own key and never in the project file.
import { describe, expect, it } from 'vitest';
import { DEFAULT_PRINT_SETTINGS } from './print-checks';
import { PRINT_LIMITS, PRINT_SETTINGS_KEY, createPrintSettingsStore, loadPrintSettings, validatePrintSettings } from './print-settings';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('print settings', () => {
  it('the defaults are the 220 x 220 x 250 mm bed, a 0.8 mm wall and a 1 mm hole', () => {
    expect(DEFAULT_PRINT_SETTINGS).toEqual({ bed: { x: 220, y: 220, z: 250 }, minWall: 0.8, minHole: 1 });
  });

  it('with nothing stored, the defaults are used', () => {
    expect(loadPrintSettings(memoryStorage())).toEqual(DEFAULT_PRINT_SETTINGS);
  });

  it('a valid saved value is kept, and each invalid one falls back on its own', () => {
    const stored = JSON.stringify({ bed: { x: 300, y: -5, z: 'tall' }, minWall: 0.5, minHole: 1e9 });
    expect(loadPrintSettings(memoryStorage({ [PRINT_SETTINGS_KEY]: stored }))).toEqual({
      bed: { x: 300, y: 220, z: 250 },
      minWall: 0.5,
      minHole: 1,
    });
  });

  it('damaged JSON gives the defaults and does not throw', () => {
    expect(loadPrintSettings(memoryStorage({ [PRINT_SETTINGS_KEY]: '{not json' }))).toEqual(DEFAULT_PRINT_SETTINGS);
  });

  it('a value outside its limits is refused: the one in force is kept and the store does not change', () => {
    const storage = memoryStorage();
    const store = createPrintSettingsStore(storage);
    const kept = store.getState().set({ ...DEFAULT_PRINT_SETTINGS, minWall: 0 });
    expect(kept.minWall).toBe(DEFAULT_PRINT_SETTINGS.minWall);
    expect(store.getState().settings.minWall).toBe(DEFAULT_PRINT_SETTINGS.minWall);
    expect(PRINT_LIMITS.minWall.min).toBeGreaterThan(0);
  });

  it('a change is saved under its own key, and reloads', () => {
    const storage = memoryStorage();
    createPrintSettingsStore(storage).getState().set({ bed: { x: 256, y: 256, z: 256 }, minWall: 0.6, minHole: 0.8 });
    expect(storage.data.has(PRINT_SETTINGS_KEY)).toBe(true);
    expect(PRINT_SETTINGS_KEY.startsWith('sketch-studio-3d.')).toBe(true);
    expect(loadPrintSettings(storage)).toEqual({ bed: { x: 256, y: 256, z: 256 }, minWall: 0.6, minHole: 0.8 });
  });

  it('no storage at all (a private window) still gives working defaults', () => {
    expect(loadPrintSettings(undefined)).toEqual(DEFAULT_PRINT_SETTINGS);
    expect(validatePrintSettings(null)).toEqual(DEFAULT_PRINT_SETTINGS);
  });
});

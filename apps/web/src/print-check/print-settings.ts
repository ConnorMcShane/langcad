// The printer and the limits of the print check (P7-05). They are browser settings: they are kept in this browser's local
// storage, under a key of their own, and are never written into the project file, so one project prints on any printer.
// Invalid or missing values take their defaults; a value that was saved by another version is kept when it is valid.
import { STORAGE_PREFIX } from '@cad/config';
import { MATERIALS } from '@cad/document';
import { createStore } from 'zustand/vanilla';
import { DEFAULT_PRINT_SETTINGS, type PrintSettings } from './print-checks';

/** The key in local storage. Namespaced like the workspace key, so a renamed product does not inherit it. */
export const PRINT_SETTINGS_KEY = `${STORAGE_PREFIX}.print-settings.v1`;

/** The limits a value may take. Outside them the value is refused and the default is kept. */
export const PRINT_LIMITS = {
  bed: { min: 10, max: 1000 },
  minWall: { min: 0.05, max: 10 },
  minHole: { min: 0.05, max: 20 },
} as const;

interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inRange(value: unknown, range: { min: number; max: number }, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= range.min && value <= range.max ? value : fallback;
}

/**
 * Complete settings from any value: each valid setting is kept, each other one takes the fallback's value (the defaults,
 * or the settings in force when a change is refused).
 */
export function validatePrintSettings(raw: unknown, fallback: PrintSettings = DEFAULT_PRINT_SETTINGS): PrintSettings {
  const p = isRecord(raw) ? raw : {};
  const bed = isRecord(p.bed) ? p.bed : {};
  return {
    bed: {
      x: inRange(bed.x, PRINT_LIMITS.bed, fallback.bed.x),
      y: inRange(bed.y, PRINT_LIMITS.bed, fallback.bed.y),
      z: inRange(bed.z, PRINT_LIMITS.bed, fallback.bed.z),
    },
    minWall: inRange(p.minWall, PRINT_LIMITS.minWall, fallback.minWall),
    minHole: inRange(p.minHole, PRINT_LIMITS.minHole, fallback.minHole),
    filament: typeof p.filament === 'string' && Object.hasOwn(MATERIALS, p.filament) && MATERIALS[p.filament]!.printed ? p.filament : fallback.filament,
  };
}

/** Reads the settings from storage. A missing store, or damaged JSON, gives the defaults. */
export function loadPrintSettings(storage: KeyValueStorage | undefined = defaultStorage()): PrintSettings {
  if (!storage) return DEFAULT_PRINT_SETTINGS;
  try {
    const text = storage.getItem(PRINT_SETTINGS_KEY);
    return validatePrintSettings(text === null ? null : JSON.parse(text));
  } catch {
    return DEFAULT_PRINT_SETTINGS;
  }
}

export function savePrintSettings(settings: PrintSettings, storage: KeyValueStorage | undefined = defaultStorage()): void {
  try {
    storage?.setItem(PRINT_SETTINGS_KEY, JSON.stringify(validatePrintSettings(settings)));
  } catch {
    // A full or blocked store keeps the settings for this session only.
  }
}

function defaultStorage(): KeyValueStorage | undefined {
  // Checked on window first: Node 25 exposes an experimental localStorage global that warns when touched.
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return undefined;
  return window.localStorage;
}

export interface PrintSettingsState {
  readonly settings: PrintSettings;
  /** Replaces the settings. A value outside its limits is refused and the old value is kept. Returns what was kept. */
  set(next: PrintSettings): PrintSettings;
}

export function createPrintSettingsStore(storage?: KeyValueStorage) {
  return createStore<PrintSettingsState>((set, get) => ({
    settings: loadPrintSettings(storage),
    set: (next) => {
      const kept = validatePrintSettings(next, get().settings);
      set({ settings: kept });
      savePrintSettings(kept, storage);
      return kept;
    },
  }));
}

/** The app's print settings. Read by the print check panel; written only through `set`. */
export const printSettingsStore = createPrintSettingsStore();

// The user's own library (ADR-034): the parts that they saved, for every project in this browser. The list is kept in local storage; the
// shape of each is a STEP file in the same store as imported files, named by its hash. A program that uses one names that hash, so a
// project keeps the shape it was made with, also when the part leaves the library.
import { STORAGE_PREFIX } from '@cad/config';
import type { OwnPart, PartShape } from '@cad/document';
import { createStore } from 'zustand/vanilla';

export const OWN_PARTS_KEY = `${STORAGE_PREFIX}.own-parts.v1`;

export interface OwnPartsState {
  readonly parts: readonly OwnPart[];
}

const isPart = (p: unknown): p is OwnPart => {
  const x = p as Partial<OwnPart> | null;
  return typeof x === 'object' && x !== null && typeof x.id === 'string' && typeof x.label === 'string' && x.label !== '' && typeof x.words === 'string'
    && ['behind', 'into', 'on', 'flat'].includes(x.sits as string) && Array.isArray(x.solids) && x.solids.length > 0 && /^[0-9a-f]{64}$/.test(x.file?.sha256 ?? '');
};

function read(): OwnPart[] {
  try {
    const all: unknown = JSON.parse(globalThis.localStorage?.getItem(OWN_PARTS_KEY) ?? '[]');
    return Array.isArray(all) ? all.filter(isPart) : [];
  } catch {
    return [];
  }
}

export const ownPartsStore = createStore<OwnPartsState>(() => ({ parts: read() }));

// A part that was saved in another tab.
globalThis.addEventListener?.('storage', (e) => {
  if ((e as StorageEvent).key === OWN_PARTS_KEY) ownPartsStore.setState({ parts: read() });
});

function write(change: (parts: readonly OwnPart[]) => OwnPart[]): boolean {
  // Read again: another tab may have saved one meanwhile.
  const parts = change(read());
  try {
    globalThis.localStorage.setItem(OWN_PARTS_KEY, JSON.stringify(parts));
  } catch {
    return false;
  }
  ownPartsStore.setState({ parts });
  return true;
}

/** Adds a part, or replaces the one with the same name. False when the browser does not let it be kept. */
export const saveOwnPart = (part: OwnPart): boolean => write((parts) => [...parts.filter((p) => p.label !== part.label), part]);
/** Takes a part out of the library. Projects that use it keep it. */
export const removeOwnPart = (id: string): boolean => write((parts) => parts.filter((p) => p.id !== id));

export const ownPartOf = (sha256: string | undefined): OwnPart | undefined => (sha256 === undefined ? undefined : ownPartsStore.getState().parts.find((p) => p.file.sha256 === sha256));

/** The hashes that the file store must keep, read fresh so that a part saved in another tab is safe too. */
export const ownPartFiles = (): string[] => read().map((p) => p.file.sha256);

/** For a part that is in the project and not in this library: where it sits is known, what it needs is not. */
export const unknownPart = (label: string): PartShape => ({ label, sits: 'behind', solids: [{ from: -1, to: 1, box: [1, 1] }] });

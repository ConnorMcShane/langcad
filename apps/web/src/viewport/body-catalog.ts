import { createStore, type StoreApi } from 'zustand/vanilla';
import type { DisplayMesh } from './display-mesh';
import { validateDisplayMesh } from './display-mesh';

/**
 * The display bodies the viewport shows, keyed by body id. Putting a body with
 * an existing id replaces it. The viewport compares entries by identity, so it
 * rebuilds only the bodies that changed. Plain Zustand, with no React, so the
 * viewport can subscribe directly.
 */
export interface BodyCatalogState {
  readonly bodies: Readonly<Record<string, DisplayMesh>>;
  /** Adds or replaces a body. Returns problems found in the mesh; the body is stored only when the list is empty. */
  putBody(mesh: DisplayMesh): string[];
  removeBody(bodyId: string): void;
  clearBodies(): void;
}

export type BodyCatalogStore = StoreApi<BodyCatalogState>;

export function createBodyCatalog(): BodyCatalogStore {
  return createStore<BodyCatalogState>()((set, get) => ({
    bodies: {},
    putBody: (mesh) => {
      const errors = validateDisplayMesh(mesh);
      if (errors.length > 0) return errors;
      set((s) => ({ bodies: { ...s.bodies, [mesh.bodyId]: mesh } }));
      return [];
    },
    removeBody: (bodyId) => {
      if (!(bodyId in get().bodies)) return;
      set((s) => {
        const next = { ...s.bodies };
        delete next[bodyId];
        return { bodies: next };
      });
    },
    clearBodies: () => {
      if (Object.keys(get().bodies).length === 0) return;
      set({ bodies: {} });
    },
  }));
}

/** The application's body catalog. The viewport reads it; the dev fixtures and, later, the modelling layer write it. */
export const bodyCatalog: BodyCatalogStore = createBodyCatalog();

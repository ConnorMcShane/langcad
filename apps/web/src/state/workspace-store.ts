import { createStore, type StoreApi } from 'zustand/vanilla';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import { useStore } from 'zustand';
import { WORKSPACE_STORAGE_KEY } from '@cad/config';
import type { ReferenceId } from '../model/reference-geometry';

export type Theme = 'dark' | 'light';
export type Projection = 'perspective' | 'orthographic';
export type PanelSide = 'left' | 'right';
export type RightTab = 'assistant' | 'properties';

export interface PanelLayout {
  width: number;
  collapsed: boolean;
}

export interface RightPanelLayout extends PanelLayout {
  tab: RightTab;
}

export interface WorkspaceState {
  /** Persisted. */
  theme: Theme;
  /** Persisted. */
  projection: Projection;
  /** Persisted. */
  leftPanel: PanelLayout;
  /** Persisted. */
  rightPanel: RightPanelLayout;
  /** Persisted. Expansion state of feature-tree nodes, keyed by node id. */
  treeExpanded: Record<string, boolean>;
  /** Transient. The single selected reference item, or null. */
  selection: ReferenceId | null;
  /** Transient. The reference item under the pointer in the tree or viewport. */
  hover: ReferenceId | null;
  /** Transient. Whether the keyboard shortcut dialog is open. */
  shortcutsOpen: boolean;
}

export interface WorkspaceActions {
  setTheme(theme: Theme): void;
  toggleTheme(): void;
  setProjection(projection: Projection): void;
  toggleProjection(): void;
  setPanelWidth(side: PanelSide, width: number): void;
  setPanelCollapsed(side: PanelSide, collapsed: boolean): void;
  togglePanel(side: PanelSide): void;
  setRightTab(tab: RightTab): void;
  setTreeExpanded(id: string, expanded: boolean): void;
  select(id: ReferenceId | null): void;
  clearSelection(): void;
  setHover(id: ReferenceId | null): void;
  setShortcutsOpen(open: boolean): void;
}

export type WorkspaceStore = WorkspaceState & WorkspaceActions;
export type WorkspaceStoreApi = StoreApi<WorkspaceStore>;

export const PANEL_MIN_WIDTH = 200;
export const PANEL_MAX_WIDTH = 440;
export const PANEL_DEFAULT_WIDTH = { left: 248, right: 300 } as const;

export function clampPanelWidth(width: number): number {
  if (!Number.isFinite(width)) return PANEL_DEFAULT_WIDTH.left;
  return Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, width)));
}

export const WORKSPACE_STATE_VERSION = 1;

export function initialWorkspaceState(): WorkspaceState {
  return {
    theme: 'dark',
    projection: 'perspective',
    leftPanel: { width: PANEL_DEFAULT_WIDTH.left, collapsed: false },
    rightPanel: { width: PANEL_DEFAULT_WIDTH.right, collapsed: false, tab: 'properties' },
    treeExpanded: { origin: true },
    selection: null,
    hover: null,
    shortcutsOpen: false,
  };
}

function defaultStorage(): StateStorage | undefined {
  // Check for window first: Node 25 exposes an experimental localStorage global that warns when touched.
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return undefined;
  return window.localStorage;
}

/**
 * Creates the workspace store. The store is plain Zustand, so the viewport class
 * can subscribe to it without React. Tests pass an in-memory storage.
 */
export function createWorkspaceStore(options: { storage?: StateStorage } = {}): WorkspaceStoreApi {
  const storage = options.storage ?? defaultStorage();
  return createStore<WorkspaceStore>()(
    persist(
      (set) => ({
        ...initialWorkspaceState(),

        setTheme: (theme) => set({ theme }),
        toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),

        setProjection: (projection) => set({ projection }),
        toggleProjection: () =>
          set((s) => ({ projection: s.projection === 'perspective' ? 'orthographic' : 'perspective' })),

        setPanelWidth: (side, width) =>
          set((s) =>
            side === 'left'
              ? { leftPanel: { ...s.leftPanel, width: clampPanelWidth(width) } }
              : { rightPanel: { ...s.rightPanel, width: clampPanelWidth(width) } },
          ),
        setPanelCollapsed: (side, collapsed) =>
          set((s) =>
            side === 'left'
              ? { leftPanel: { ...s.leftPanel, collapsed } }
              : { rightPanel: { ...s.rightPanel, collapsed } },
          ),
        togglePanel: (side) =>
          set((s) =>
            side === 'left'
              ? { leftPanel: { ...s.leftPanel, collapsed: !s.leftPanel.collapsed } }
              : { rightPanel: { ...s.rightPanel, collapsed: !s.rightPanel.collapsed } },
          ),
        setRightTab: (tab) => set((s) => ({ rightPanel: { ...s.rightPanel, tab } })),

        setTreeExpanded: (id, expanded) =>
          set((s) => ({ treeExpanded: { ...s.treeExpanded, [id]: expanded } })),

        select: (selection) => set({ selection }),
        clearSelection: () => set({ selection: null }),
        setHover: (hover) => set({ hover }),
        setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
      }),
      {
        name: WORKSPACE_STORAGE_KEY,
        version: WORKSPACE_STATE_VERSION,
        storage: createJSONStorage(() => storage ?? noStorage),
        partialize: (s) => ({
          theme: s.theme,
          projection: s.projection,
          leftPanel: s.leftPanel,
          rightPanel: s.rightPanel,
          treeExpanded: s.treeExpanded,
        }),
        merge: (persisted, current) => {
          const p = (persisted ?? {}) as Partial<WorkspaceState>;
          return {
            ...current,
            theme: p.theme === 'light' || p.theme === 'dark' ? p.theme : current.theme,
            projection:
              p.projection === 'perspective' || p.projection === 'orthographic' ? p.projection : current.projection,
            leftPanel: sanitisePanel(p.leftPanel, current.leftPanel),
            rightPanel: {
              ...sanitisePanel(p.rightPanel, current.rightPanel),
              tab: p.rightPanel?.tab === 'assistant' ? 'assistant' : 'properties',
            },
            treeExpanded: { ...current.treeExpanded, ...(p.treeExpanded ?? {}) },
          };
        },
      },
    ),
  );
}

function sanitisePanel<T extends PanelLayout>(value: Partial<PanelLayout> | undefined, fallback: T): T {
  if (!value) return fallback;
  return {
    ...fallback,
    width: typeof value.width === 'number' ? clampPanelWidth(value.width) : fallback.width,
    collapsed: typeof value.collapsed === 'boolean' ? value.collapsed : fallback.collapsed,
  };
}

/** Storage used when none is available (e.g. non-browser runtimes): nothing persists. */
const noStorage: StateStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

/** The application's single workspace store. */
export const workspaceStore: WorkspaceStoreApi = createWorkspaceStore();

/** React binding. Components subscribe to slices; the viewport subscribes directly. */
export function useWorkspace<T>(selector: (state: WorkspaceStore) => T): T {
  return useStore(workspaceStore, selector);
}

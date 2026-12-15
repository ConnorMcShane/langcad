import { createStore, type StoreApi } from 'zustand/vanilla';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import { useStore } from 'zustand';
import { WORKSPACE_STORAGE_KEY } from '@cad/config';
import {
  ALL_FILTERS_ON,
  isSameSelection,
  toggleSelection,
  type FilterKind,
  type SelectionFilter,
  type SelectionItem,
} from '../model/selection';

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

/** Section view settings. The viewport turns them into one clipping plane. `axis` is the plane normal. */
export interface SectionSettings {
  enabled: boolean;
  axis: 'x' | 'y' | 'z';
  /** Offset of the plane along its normal, in model units. */
  offset: number;
  /** When true the kept side is the other side of the plane. */
  flipped: boolean;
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
  /** Transient. The selected items, in the order they were picked. Reference items, bodies and topology share one list. */
  selection: SelectionItem[];
  /** Transient. The item under the pointer in the tree or viewport, or null. */
  hover: SelectionItem | null;
  /** Transient. Which kinds the viewport picks. At least one is always on. */
  selectionFilter: SelectionFilter;
  /** Transient. Section view settings. */
  section: SectionSettings;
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
  /** Replaces the selection with one item, or clears it when given null. */
  select(item: SelectionItem | null): void;
  /** Adds the item to the selection, or removes it when already selected (Shift-click). */
  toggleSelected(item: SelectionItem): void;
  clearSelection(): void;
  setHover(item: SelectionItem | null): void;
  setSelectionFilter(kind: FilterKind, enabled: boolean): void;
  toggleSelectionFilter(kind: FilterKind): void;
  setSection(patch: Partial<SectionSettings>): void;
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

export const INITIAL_SECTION: SectionSettings = { enabled: false, axis: 'z', offset: 0, flipped: false };

export function initialWorkspaceState(): WorkspaceState {
  return {
    theme: 'dark',
    projection: 'perspective',
    leftPanel: { width: PANEL_DEFAULT_WIDTH.left, collapsed: false },
    rightPanel: { width: PANEL_DEFAULT_WIDTH.right, collapsed: false, tab: 'properties' },
    treeExpanded: { origin: true },
    selection: [],
    hover: null,
    selectionFilter: { ...ALL_FILTERS_ON },
    section: { ...INITIAL_SECTION },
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

        select: (item) => set({ selection: item ? [item] : [] }),
        toggleSelected: (item) => set((s) => ({ selection: toggleSelection(s.selection, item) })),
        clearSelection: () => set((s) => (s.selection.length === 0 ? s : { selection: [] })),
        setHover: (item) =>
          set((s) => {
            if (item === null && s.hover === null) return s;
            if (item && s.hover && isSameSelection(item, s.hover)) return s;
            return { hover: item };
          }),
        setSelectionFilter: (kind, enabled) =>
          set((s) => filterPatch(s, kind, enabled)),
        toggleSelectionFilter: (kind) => set((s) => filterPatch(s, kind, !s.selectionFilter[kind])),
        setSection: (patch) => set((s) => ({ section: { ...s.section, ...sanitiseSection(patch, s.section) } })),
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
        // Version changes are migrated, not discarded: every valid saved setting is kept and the rest take defaults.
        migrate: (persisted) => validatePersisted(persisted),
        merge: (persisted, current) => ({ ...current, ...validatePersisted(persisted) }),
      },
    ),
  );
}

/**
 * Turns a filter change into a state patch. The last enabled filter cannot be
 * switched off, so the viewport always has something it can pick. Returns the
 * same state when nothing changes, so subscribers are not woken.
 */
function filterPatch(
  s: Pick<WorkspaceState, 'selectionFilter'>,
  kind: FilterKind,
  enabled: boolean,
): Partial<WorkspaceState> | Pick<WorkspaceState, 'selectionFilter'> {
  const next: SelectionFilter = { ...s.selectionFilter, [kind]: enabled };
  if (!next.face && !next.edge && !next.vertex && !next.body) return s;
  if (next[kind] === s.selectionFilter[kind]) return s;
  return { selectionFilter: next };
}

function sanitiseSection(patch: Partial<SectionSettings>, current: SectionSettings): Partial<SectionSettings> {
  const out: Partial<SectionSettings> = {};
  if (typeof patch.enabled === 'boolean') out.enabled = patch.enabled;
  if (patch.axis === 'x' || patch.axis === 'y' || patch.axis === 'z') out.axis = patch.axis;
  if (typeof patch.flipped === 'boolean') out.flipped = patch.flipped;
  if (typeof patch.offset === 'number') out.offset = Number.isFinite(patch.offset) ? patch.offset : current.offset;
  return out;
}

/** The settings that survive a reload. Everything else is transient and never saved. */
type PersistedWorkspace = Pick<WorkspaceState, 'theme' | 'projection' | 'leftPanel' | 'rightPanel' | 'treeExpanded'>;

/**
 * Turns any value read from storage into complete persisted settings. Each valid setting is kept; a missing or
 * invalid one takes its default. Works for damaged values, and for values written by another version of the app:
 * a version change is migrated this way, never discarded. Tree expansion keeps only string keys with boolean values.
 */
function validatePersisted(raw: unknown): PersistedWorkspace {
  const defaults = initialWorkspaceState();
  const p = isRecord(raw) ? raw : {};
  const rightTab = isRecord(p.rightPanel) && p.rightPanel.tab === 'assistant' ? 'assistant' : 'properties';

  const treeExpanded: Record<string, boolean> = { ...defaults.treeExpanded };
  if (isRecord(p.treeExpanded)) {
    for (const [id, open] of Object.entries(p.treeExpanded)) {
      if (typeof open === 'boolean') treeExpanded[id] = open;
    }
  }

  return {
    theme: p.theme === 'light' || p.theme === 'dark' ? p.theme : defaults.theme,
    projection: p.projection === 'perspective' || p.projection === 'orthographic' ? p.projection : defaults.projection,
    leftPanel: validatePanel(p.leftPanel, defaults.leftPanel),
    rightPanel: { ...validatePanel(p.rightPanel, defaults.rightPanel), tab: rightTab },
    treeExpanded,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Width and collapsed flag from storage; each invalid field takes the fallback's value. */
function validatePanel<T extends PanelLayout>(value: unknown, fallback: T): T {
  const v = isRecord(value) ? value : {};
  return {
    ...fallback,
    width: typeof v.width === 'number' && Number.isFinite(v.width) ? clampPanelWidth(v.width) : fallback.width,
    collapsed: typeof v.collapsed === 'boolean' ? v.collapsed : fallback.collapsed,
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

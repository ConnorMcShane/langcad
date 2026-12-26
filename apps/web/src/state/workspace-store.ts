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
  type TopoPick,
} from '../model/selection';

export type Theme = 'dark' | 'light';
export type Projection = 'perspective' | 'orthographic';
export type PanelSide = 'left' | 'right';
export type RightTab = 'assistant' | 'properties';
/** Origin planes: 'auto' fades them once a body exists (the default), 'show' keeps them, 'hide' removes them. */
export type OriginPlanesMode = 'auto' | 'show' | 'hide';
/** The feature dialog open in the left panel: a new feature of a kind, or an existing feature being edited. */
/** `method` picks the method of a split tool: a circular pattern, for example. */
export type FeatureDialogState =
  | { readonly mode: 'create'; readonly kind: 'extrude' | 'revolve' | 'sweep' | 'loft' | 'helix' | 'fillet' | 'chamfer' | 'shell' | 'hole' | 'pattern' | 'mirror' | 'boolean' | 'split' | 'thread' | 'move' | 'rotate' | 'scale' | 'thicken' | 'draft' | 'rib' | 'surface' | 'standardPart' | 'place' | 'cable' | 'text'; readonly method?: 'linear' | 'circular' | 'union' | 'subtract' | 'intersect' } | { readonly mode: 'edit'; readonly featureId: string };
/** The offset-plane dialog: a new plane, or an existing offset plane by its feature id. */
export type PlaneDialogState = { readonly mode: 'create' } | { readonly mode: 'edit'; readonly featureId: string };

/** The joint dialog: a new joint, or the one with this name in the program. */
/** The window for joints. With `gears` it draws gears and belts, which are joined from the start. */
export type JointDialogState = { readonly id: string | null; readonly gears?: true };

/** What a click in the viewport adds to the selection while a dialog waits for picks. */
export type PickKind = 'edge' | 'face';

/**
 * Transient. The mode the toolbar, shortcuts and viewport follow. `part` is the feature modelling mode. `sketch` is a
 * sketch being drawn on `sketchId`; `isNew` is true for a sketch that is not yet in the feature list.
 */
export type WorkspaceMode = { readonly kind: 'part' } | { readonly kind: 'sketch'; readonly sketchId: string; readonly isNew: boolean };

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
  /** Transient. Whether the tool search (Alt+C) is open. */
  toolSearchOpen: boolean;
  /** Transient. Whether the Program pane (the model as text) is open. */
  programOpen: boolean;
  /** Persisted. Whether origin planes are faded, shown or hidden. */
  originPlanes: OriginPlanesMode;
  /** The part tools on the bar, by id, when the user chose them. Null: the usual ones. The rest are under More. */
  barTools: readonly string[] | null;
  /** Transient. The feature dialog in the left panel, or null. */
  featureDialog: FeatureDialogState | null;
  /** Transient. The offset-plane dialog: a new plane, or the edit of one. Its own dialog, not a feature dialog. */
  planeDialog: PlaneDialogState | null;
  jointDialog: JointDialogState | null;
  /** Transient. While a dialog waits for picks, the kind of item a viewport click adds. Null otherwise. */
  pickKind: PickKind | null;
  /**
   * Transient. The picks of the open dialog, kept apart from the selection so a preview that consumes an edge does not
   * drop it. Each pick is a key in the input body; the dialog resolves it when it builds.
   */
  dialogPicks: readonly TopoPick[];
  /** A sweep that takes body edges (P7-06): while on, an edge click is a chain click (`clickEdgeChain`), not a plain pick. */
  edgeChainOn: boolean;
  /** The last edge click of a sweep path, with a sequence number, so each click is seen once. */
  edgeChainClick: { readonly seq: number; readonly pick: TopoPick; readonly additive: boolean } | null;
  /** Transient. Whether an open dialog shows its result (picks are then not shown or changed). */
  dialogResultShown: boolean;
  /** Transient. A short message about the last command that did nothing, shown in the viewport status line. */
  notice: string | null;
  /** Transient. The feature highlighted in the tree (picked there, or owning the selected face or edge). */
  featureSelection: string | null;
  /** Transient. Bodies hidden with their tree toggle. Hidden bodies are not drawn and cannot be picked. */
  hiddenBodies: readonly string[];
  /** Transient. The current mode: part modelling, or drawing a sketch. See WorkspaceMode. */
  mode: WorkspaceMode;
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
  setToolSearchOpen(open: boolean): void;
  setProgramOpen(open: boolean): void;
  setOriginPlanes(mode: OriginPlanesMode): void;
  setBarTools(ids: readonly string[] | null): void;
  setFeatureDialog(dialog: FeatureDialogState | null): void;
  setPlaneDialog(dialog: PlaneDialogState | null): void;
  setJointDialog(dialog: JointDialogState | null): void;
  setPickKind(kind: PickKind | null): void;
  /** Replaces the selection with the given items, in order. */
  selectItems(items: readonly SelectionItem[]): void;
  setFeatureSelection(featureId: string | null): void;
  /** Shows a message for a few seconds. A newer message replaces it. */
  showNotice(text: string): void;
  /** Clears the message now, if it is still showing. */
  clearNotice(): void;
  /** Adds a pick, or removes it when the same edge or face is already picked. */
  togglePick(pick: TopoPick): void;
  setEdgeChainOn(on: boolean): void;
  clickEdgeChain(pick: TopoPick, additive: boolean): void;
  setDialogPicks(picks: readonly TopoPick[]): void;
  setDialogResultShown(shown: boolean): void;
  setBodyVisible(bodyId: string, visible: boolean): void;
  setMode(mode: WorkspaceMode): void;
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

/** How long a notice stays in the status line. */
const NOTICE_MS = 4000;
let noticeSeq = 0;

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
    toolSearchOpen: false,
    programOpen: false,
    originPlanes: 'auto',
    barTools: null,
    featureDialog: null,
    planeDialog: null,
    jointDialog: null,
    pickKind: null,
    dialogPicks: [],
    edgeChainOn: false,
    edgeChainClick: null,
    dialogResultShown: false,
    notice: null,
    featureSelection: null,
    hiddenBodies: [],
    mode: { kind: 'part' },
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
        setToolSearchOpen: (toolSearchOpen) => set({ toolSearchOpen }),
        setProgramOpen: (programOpen) => set({ programOpen }),
        setOriginPlanes: (originPlanes) => set({ originPlanes }),
        setBarTools: (barTools) => set({ barTools }),
        setFeatureDialog: (featureDialog) =>
          set((s) =>
            featureDialog === null
              ? { featureDialog, pickKind: null, dialogPicks: [], dialogResultShown: false }
              : { featureDialog, pickKind: s.pickKind },
          ),
        setPlaneDialog: (planeDialog) => set({ planeDialog }),
        setJointDialog: (jointDialog) => set({ jointDialog, dialogPicks: [] }),
        setPickKind: (pickKind) => set({ pickKind }),
        selectItems: (items) => set({ selection: [...items] }),
        togglePick: (pick) =>
          set((s) => {
            const same = (p: TopoPick) => p.kind === pick.kind && p.bodyId === pick.bodyId && p.key === pick.key;
            return { dialogPicks: s.dialogPicks.some(same) ? s.dialogPicks.filter((p) => !same(p)) : [...s.dialogPicks, pick] };
          }),
        setDialogPicks: (dialogPicks) => set({ dialogPicks: [...dialogPicks] }),
        setEdgeChainOn: (edgeChainOn) => set((s) => (s.edgeChainOn === edgeChainOn ? s : { edgeChainOn, edgeChainClick: null })),
        clickEdgeChain: (pick, additive) => set((s) => ({ edgeChainClick: { seq: (s.edgeChainClick?.seq ?? 0) + 1, pick, additive } })),
        setDialogResultShown: (dialogResultShown) => set({ dialogResultShown }),
        clearNotice: () => set({ notice: null }),
        showNotice: (text) => {
          const id = ++noticeSeq;
          set({ notice: text });
          setTimeout(() => {
            if (id === noticeSeq) set({ notice: null });
          }, NOTICE_MS);
        },
        setFeatureSelection: (featureSelection) => set((s) => (s.featureSelection === featureSelection ? s : { featureSelection })),
        setMode: (mode) => set({ mode }),
        setBodyVisible: (bodyId, visible) =>
          set((s) => {
            const hidden = s.hiddenBodies.filter((id) => id !== bodyId);
            if (visible) return hidden.length === s.hiddenBodies.length ? s : { hiddenBodies: hidden };
            return { hiddenBodies: [...hidden, bodyId] };
          }),
      }),
      {
        name: WORKSPACE_STORAGE_KEY,
        version: WORKSPACE_STATE_VERSION,
        storage: createJSONStorage(() => storage ?? noStorage),
        partialize: (s): PersistedWorkspace => ({
          theme: s.theme,
          projection: s.projection,
          leftPanel: s.leftPanel,
          rightPanel: s.rightPanel,
          treeExpanded: s.treeExpanded,
          originPlanes: s.originPlanes,
          barTools: s.barTools,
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
export type PersistedWorkspace = Pick<
  WorkspaceState,
  'theme' | 'projection' | 'leftPanel' | 'rightPanel' | 'treeExpanded' | 'originPlanes' | 'barTools'
>;

type Validator<K extends keyof PersistedWorkspace> = (raw: unknown, fallback: PersistedWorkspace[K]) => PersistedWorkspace[K];

/**
 * One validator per persisted setting. The mapped type requires a key for every PersistedWorkspace field, so a new
 * persisted setting without a validator does not compile. validatePersisted and partialize are typed the same way.
 */
const PERSISTED_VALIDATORS: { [K in keyof PersistedWorkspace]: Validator<K> } = {
  theme: (raw, fallback) => (raw === 'light' || raw === 'dark' ? raw : fallback),
  projection: (raw, fallback) => (raw === 'perspective' || raw === 'orthographic' ? raw : fallback),
  originPlanes: (raw, fallback) => (raw === 'auto' || raw === 'show' || raw === 'hide' ? raw : fallback),
  barTools: (raw, fallback) => (Array.isArray(raw) && raw.every((x) => typeof x === 'string') ? raw : fallback),
  leftPanel: (raw, fallback) => validatePanel(raw, fallback),
  rightPanel: (raw, fallback) => ({
    ...validatePanel(raw, fallback),
    tab: isRecord(raw) && raw.tab === 'assistant' ? 'assistant' : 'properties',
  }),
  treeExpanded: (raw, fallback) => {
    const expanded: Record<string, boolean> = { ...fallback };
    if (isRecord(raw)) {
      for (const [id, open] of Object.entries(raw)) {
        if (typeof open === 'boolean') expanded[id] = open;
      }
    }
    return expanded;
  },
};

/**
 * Turns any value read from storage into complete persisted settings. Each valid setting is kept; a missing or
 * invalid one takes its default. Works for damaged values, and for values written by another version of the app:
 * a version change is migrated this way, never discarded.
 */
export function validatePersisted(raw: unknown): PersistedWorkspace {
  const defaults = initialWorkspaceState();
  const p = isRecord(raw) ? raw : {};
  return {
    theme: PERSISTED_VALIDATORS.theme(p.theme, defaults.theme),
    projection: PERSISTED_VALIDATORS.projection(p.projection, defaults.projection),
    originPlanes: PERSISTED_VALIDATORS.originPlanes(p.originPlanes, defaults.originPlanes),
    barTools: PERSISTED_VALIDATORS.barTools(p.barTools, defaults.barTools),
    leftPanel: PERSISTED_VALIDATORS.leftPanel(p.leftPanel, defaults.leftPanel),
    rightPanel: PERSISTED_VALIDATORS.rightPanel(p.rightPanel, defaults.rightPanel),
    treeExpanded: PERSISTED_VALIDATORS.treeExpanded(p.treeExpanded, defaults.treeExpanded),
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

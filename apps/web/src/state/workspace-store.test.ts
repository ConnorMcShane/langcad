import { describe, expect, it, vi } from 'vitest';
import type { StateStorage } from 'zustand/middleware';
import { WORKSPACE_STORAGE_KEY } from '@cad/config';
import type { SelectionItem } from '../model/selection';
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  clampPanelWidth,
  WORKSPACE_STATE_VERSION,
  createWorkspaceStore,
  initialWorkspaceState,
  validatePersisted,
} from './workspace-store';

function memoryStorage(seed?: Record<string, string>): StateStorage & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(seed ?? {}));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

describe('workspace store defaults', () => {
  it('starts in the dark theme, perspective, with both panels open at default widths', () => {
    const s = createWorkspaceStore({ storage: memoryStorage() }).getState();
    expect(s.theme).toBe('dark');
    expect(s.projection).toBe('perspective');
    expect(s.leftPanel).toEqual({ width: PANEL_DEFAULT_WIDTH.left, collapsed: false });
    expect(s.rightPanel.collapsed).toBe(false);
    expect(s.rightPanel.width).toBe(PANEL_DEFAULT_WIDTH.right);
    expect(s.selection).toEqual([]);
    expect(s.shortcutsOpen).toBe(false);
  });

  it('expands the origin folder by default', () => {
    expect(initialWorkspaceState().treeExpanded.origin).toBe(true);
  });
});

describe('theme and projection', () => {
  it('toggles the theme back and forth', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().toggleTheme();
    expect(store.getState().theme).toBe('light');
    store.getState().toggleTheme();
    expect(store.getState().theme).toBe('dark');
  });

  it('toggles between perspective and orthographic', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().toggleProjection();
    expect(store.getState().projection).toBe('orthographic');
    store.getState().setProjection('perspective');
    expect(store.getState().projection).toBe('perspective');
  });
});

describe('panel layout', () => {
  it('clamps panel widths into the allowed range', () => {
    expect(clampPanelWidth(10)).toBe(PANEL_MIN_WIDTH);
    expect(clampPanelWidth(10_000)).toBe(PANEL_MAX_WIDTH);
    expect(clampPanelWidth(301.4)).toBe(301);
    expect(clampPanelWidth(Number.NaN)).toBe(PANEL_DEFAULT_WIDTH.left);
  });

  it('applies the clamp when a width is set through the store', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().setPanelWidth('right', 900);
    expect(store.getState().rightPanel.width).toBe(PANEL_MAX_WIDTH);
    store.getState().setPanelWidth('left', 50);
    expect(store.getState().leftPanel.width).toBe(PANEL_MIN_WIDTH);
  });

  it('collapses and expands each panel independently', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().togglePanel('left');
    expect(store.getState().leftPanel.collapsed).toBe(true);
    expect(store.getState().rightPanel.collapsed).toBe(false);
    store.getState().setPanelCollapsed('left', false);
    expect(store.getState().leftPanel.collapsed).toBe(false);
  });

  it('switches the right panel tab', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().setRightTab('assistant');
    expect(store.getState().rightPanel.tab).toBe('assistant');
    expect(store.getState().rightPanel.width).toBe(PANEL_DEFAULT_WIDTH.right);
  });
});

const XZ: SelectionItem = { kind: 'reference', id: 'plane-xz' };
const ORIGIN: SelectionItem = { kind: 'reference', id: 'origin' };
const XY: SelectionItem = { kind: 'reference', id: 'plane-xy' };
const YZ: SelectionItem = { kind: 'reference', id: 'plane-yz' };
const FACE_3: SelectionItem = { kind: 'face', bodyId: 'box', index: 3 };

describe('selection and hover', () => {
  it('selects a reference item and clears it', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().select(XZ);
    expect(store.getState().selection).toEqual([XZ]);
    store.getState().clearSelection();
    expect(store.getState().selection).toEqual([]);
  });

  it('replaces the selection on a plain select, and clears it when given null', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().select(XZ);
    store.getState().select(FACE_3);
    expect(store.getState().selection).toEqual([FACE_3]);
    store.getState().select(null);
    expect(store.getState().selection).toEqual([]);
  });

  it('adds with toggleSelected (Shift-click) and removes an item that is already selected', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().select(XY);
    store.getState().toggleSelected(FACE_3);
    expect(store.getState().selection).toEqual([XY, FACE_3]);
    store.getState().toggleSelected(XY);
    expect(store.getState().selection).toEqual([FACE_3]);
  });

  it('tracks hover separately from selection', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().select(ORIGIN);
    store.getState().setHover(XY);
    expect(store.getState().selection).toEqual([ORIGIN]);
    expect(store.getState().hover).toEqual(XY);
  });

  it('does not wake subscribers when the hover or selection is unchanged', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    let calls = 0;
    store.subscribe(() => {
      calls++;
    });
    store.getState().setHover(FACE_3);
    store.getState().setHover({ kind: 'face', bodyId: 'box', index: 3 });
    expect(calls).toBe(1);
    store.getState().clearSelection();
    expect(calls).toBe(1);
  });

  it('notifies subscribers of a change', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    const seen: string[][] = [];
    store.subscribe((s, prev) => {
      if (s.selection !== prev.selection) seen.push(s.selection.map((i) => JSON.stringify(i)));
    });
    store.getState().select(YZ);
    store.getState().clearSelection();
    expect(seen).toEqual([[JSON.stringify(YZ)], []]);
  });
});

describe('selection filters', () => {
  it('starts with every kind enabled', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    expect(store.getState().selectionFilter).toEqual({ face: true, edge: true, vertex: true, body: true });
  });

  it('toggles one kind at a time', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().toggleSelectionFilter('edge');
    expect(store.getState().selectionFilter.edge).toBe(false);
    expect(store.getState().selectionFilter.face).toBe(true);
    store.getState().setSelectionFilter('edge', true);
    expect(store.getState().selectionFilter.edge).toBe(true);
  });

  it('never switches off the last enabled kind, so the viewport always has something to pick', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().setSelectionFilter('face', false);
    store.getState().setSelectionFilter('edge', false);
    store.getState().setSelectionFilter('vertex', false);
    store.getState().setSelectionFilter('body', false);
    expect(store.getState().selectionFilter).toEqual({ face: false, edge: false, vertex: false, body: true });
  });

  it('keeps filters out of persisted storage', () => {
    const storage = memoryStorage();
    const store = createWorkspaceStore({ storage });
    store.getState().setSelectionFilter('face', false);
    const saved = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY) ?? '{}');
    expect(saved.state.selectionFilter).toBeUndefined();
  });
});

describe('section settings', () => {
  it('starts off, on the Z axis, at offset zero', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    expect(store.getState().section).toEqual({ enabled: false, axis: 'z', offset: 0, flipped: false });
  });

  it('accepts valid patches and ignores invalid axis values and non-finite offsets', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().setSection({ enabled: true, axis: 'x', offset: 12.5 });
    expect(store.getState().section).toMatchObject({ enabled: true, axis: 'x', offset: 12.5 });
    store.getState().setSection({ axis: 'w' as unknown as 'x', offset: Number.NaN });
    expect(store.getState().section).toMatchObject({ axis: 'x', offset: 12.5 });
  });
});

describe('persistence', () => {
  it('writes theme, projection, layout and tree state, but not transient selection', () => {
    const storage = memoryStorage();
    const store = createWorkspaceStore({ storage });
    store.getState().setTheme('light');
    store.getState().setProjection('orthographic');
    store.getState().setPanelWidth('left', 320);
    store.getState().select({ kind: 'reference', id: 'origin' });
    store.getState().setShortcutsOpen(true);

    const saved = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY) ?? '{}');
    expect(saved.state.theme).toBe('light');
    expect(saved.state.projection).toBe('orthographic');
    expect(saved.state.leftPanel.width).toBe(320);
    expect(saved.state.selection).toBeUndefined();
    expect(saved.state.shortcutsOpen).toBeUndefined();
  });

  it('restores everything saved in a new store instance', () => {
    const storage = memoryStorage();
    createWorkspaceStore({ storage }).getState().setTheme('light');
    createWorkspaceStore({ storage }).getState().setPanelCollapsed('right', true);

    const restored = createWorkspaceStore({ storage }).getState();
    expect(restored.theme).toBe('light');
    expect(restored.rightPanel.collapsed).toBe(true);
  });

  it('ignores invalid persisted values and keeps defaults for them', () => {
    const storage = memoryStorage({
      [WORKSPACE_STORAGE_KEY]: JSON.stringify({
        state: {
          theme: 'purple',
          projection: 'isometric',
          leftPanel: { width: 'wide', collapsed: 'yes' },
          rightPanel: { width: 9999, collapsed: true, tab: 'nonsense' },
        },
        version: 1,
      }),
    });
    const s = createWorkspaceStore({ storage }).getState();
    expect(s.theme).toBe('dark');
    expect(s.projection).toBe('perspective');
    expect(s.leftPanel).toEqual({ width: PANEL_DEFAULT_WIDTH.left, collapsed: false });
    expect(s.rightPanel.width).toBe(PANEL_MAX_WIDTH);
    expect(s.rightPanel.collapsed).toBe(true);
    expect(s.rightPanel.tab).toBe('properties');
  });
});

describe('saved settings from another version or a damaged save', () => {
  it('keeps every saved setting when the stored version is older, and saves it again at the current version', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const storage = memoryStorage({
        [WORKSPACE_STORAGE_KEY]: JSON.stringify({
          state: {
            theme: 'light',
            projection: 'orthographic',
            leftPanel: { width: 300, collapsed: true },
            rightPanel: { width: 260, collapsed: false, tab: 'assistant' },
            treeExpanded: { origin: false, body1: true },
          },
          version: 0,
        }),
      });
      const s = createWorkspaceStore({ storage }).getState();
      expect(s.theme).toBe('light');
      expect(s.projection).toBe('orthographic');
      expect(s.leftPanel).toEqual({ width: 300, collapsed: true });
      expect(s.rightPanel).toEqual({ width: 260, collapsed: false, tab: 'assistant' });
      expect(s.treeExpanded).toEqual({ origin: false, body1: true });
      expect(errors).not.toHaveBeenCalled();

      const saved = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY) ?? '{}');
      expect(saved.version).toBe(WORKSPACE_STATE_VERSION);
      expect(saved.state.theme).toBe('light');
    } finally {
      errors.mockRestore();
    }
  });

  it('keeps the valid settings of a newer version and defaults only the ones it does not understand', () => {
    const storage = memoryStorage({
      [WORKSPACE_STORAGE_KEY]: JSON.stringify({
        state: {
          theme: 'light',
          projection: 'isometric',
          leftPanel: { width: 280, collapsed: false, pinned: true },
          rightPanel: { width: 9999, collapsed: true, tab: 'assistant' },
          treeExpanded: { origin: true },
          somethingNew: { a: 1 },
        },
        version: 7,
      }),
    });
    const s = createWorkspaceStore({ storage }).getState();
    expect(s.theme).toBe('light');
    expect(s.projection).toBe('perspective');
    expect(s.leftPanel).toEqual({ width: 280, collapsed: false });
    expect(s.rightPanel).toEqual({ width: PANEL_MAX_WIDTH, collapsed: true, tab: 'assistant' });
    expect(s.treeExpanded).toEqual({ origin: true });
  });

  it('keeps the valid parts of a damaged save and defaults the rest', () => {
    const storage = memoryStorage({
      [WORKSPACE_STORAGE_KEY]: JSON.stringify({
        state: {
          theme: 'light',
          projection: 42,
          leftPanel: 'left',
          rightPanel: { width: Number.NaN, collapsed: 'no', tab: 'properties' },
          treeExpanded: { origin: 'yes', body1: false, body2: 1, list: [true] },
        },
        version: 1,
      }),
    });
    const s = createWorkspaceStore({ storage }).getState();
    expect(s.theme).toBe('light');
    expect(s.projection).toBe('perspective');
    expect(s.leftPanel).toEqual({ width: PANEL_DEFAULT_WIDTH.left, collapsed: false });
    expect(s.rightPanel).toEqual({ width: PANEL_DEFAULT_WIDTH.right, collapsed: false, tab: 'properties' });
    expect(s.treeExpanded).toEqual({ origin: true, body1: false });
  });

  it('starts with every default when the saved text is not JSON, and does not throw', () => {
    const storage = memoryStorage({ [WORKSPACE_STORAGE_KEY]: '{"state": {"theme": "li' });
    const s = createWorkspaceStore({ storage }).getState();
    expect(s.theme).toBe('dark');
    expect(s.leftPanel).toEqual({ width: PANEL_DEFAULT_WIDTH.left, collapsed: false });
    expect(s.treeExpanded).toEqual({ origin: true });
  });

  it('starts with every default when the saved state is not an object', () => {
    const storage = memoryStorage({ [WORKSPACE_STORAGE_KEY]: JSON.stringify({ state: [1, 2], version: 1 }) });
    const s = createWorkspaceStore({ storage }).getState();
    expect(s.theme).toBe('dark');
    expect(s.rightPanel.tab).toBe('properties');
  });
});

describe('every persisted setting has a validator', () => {
  it('keeps origin planes across a reload, and falls back to auto for an invalid value', () => {
    const storage = memoryStorage();
    createWorkspaceStore({ storage }).getState().setOriginPlanes('show');
    expect(createWorkspaceStore({ storage }).getState().originPlanes).toBe('show');

    const damaged = memoryStorage({
      [WORKSPACE_STORAGE_KEY]: JSON.stringify({ state: { originPlanes: 'sometimes' }, version: 1 }),
    });
    expect(createWorkspaceStore({ storage: damaged }).getState().originPlanes).toBe('auto');
  });

  it('round-trips every persisted setting, so a new one cannot be dropped on load without a test failing', () => {
    const storage = memoryStorage();
    const store = createWorkspaceStore({ storage });
    store.getState().setTheme('light');
    store.getState().setProjection('orthographic');
    store.getState().setPanelWidth('left', 330);
    store.getState().setPanelCollapsed('right', true);
    store.getState().setRightTab('assistant');
    store.getState().setTreeExpanded('body-1', false);
    store.getState().setOriginPlanes('hide');

    const saved = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY) ?? '{}');
    // If a persisted field is added, this list must change too, and the new field needs a validator and a value here.
    expect(Object.keys(saved.state).sort()).toEqual(
      ['barTools', 'leftPanel', 'originPlanes', 'projection', 'rightPanel', 'theme', 'treeExpanded'],
    );
    const restored = createWorkspaceStore({ storage }).getState();
    expect(restored.theme).toBe('light');
    expect(restored.projection).toBe('orthographic');
    expect(restored.leftPanel).toEqual({ width: 330, collapsed: false });
    expect(restored.rightPanel).toEqual({ width: PANEL_DEFAULT_WIDTH.right, collapsed: true, tab: 'assistant' });
    expect(restored.treeExpanded).toMatchObject({ 'body-1': false });
    expect(restored.originPlanes).toBe('hide');
  });

  it('validatePersisted returns every persisted key, so none is left out of a saved state', () => {
    expect(Object.keys(validatePersisted({})).sort()).toEqual(
      ['barTools', 'leftPanel', 'originPlanes', 'projection', 'rightPanel', 'theme', 'treeExpanded'],
    );
  });
});

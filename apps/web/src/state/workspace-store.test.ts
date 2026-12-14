import { describe, expect, it } from 'vitest';
import type { StateStorage } from 'zustand/middleware';
import { WORKSPACE_STORAGE_KEY } from '@cad/config';
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  clampPanelWidth,
  createWorkspaceStore,
  initialWorkspaceState,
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
    expect(s.selection).toBeNull();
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

describe('selection and hover', () => {
  it('selects a reference item and clears it', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().select('plane-xz');
    expect(store.getState().selection).toBe('plane-xz');
    store.getState().clearSelection();
    expect(store.getState().selection).toBeNull();
  });

  it('tracks hover separately from selection', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    store.getState().select('origin');
    store.getState().setHover('plane-xy');
    expect(store.getState().selection).toBe('origin');
    expect(store.getState().hover).toBe('plane-xy');
  });

  it('notifies subscribers of a change', () => {
    const store = createWorkspaceStore({ storage: memoryStorage() });
    const seen: (string | null)[] = [];
    store.subscribe((s, prev) => {
      if (s.selection !== prev.selection) seen.push(s.selection);
    });
    store.getState().select('plane-yz');
    store.getState().clearSelection();
    expect(seen).toEqual(['plane-yz', null]);
  });
});

describe('persistence', () => {
  it('writes theme, projection, layout and tree state, but not transient selection', () => {
    const storage = memoryStorage();
    const store = createWorkspaceStore({ storage });
    store.getState().setTheme('light');
    store.getState().setProjection('orthographic');
    store.getState().setPanelWidth('left', 320);
    store.getState().select('origin');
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

import type { ViewportCommand } from '../viewport/scene-viewport';
import type { StandardView } from '../viewport/camera-math';
import type { WorkspaceStoreApi } from '../state/workspace-store';
import { toggleMeasure } from '../measure/measure-controller';

/**
 * The single list of user commands. Toolbar buttons, the view cube, keyboard
 * shortcuts and the shortcut sheet all dispatch through these, so each action
 * exists in one place.
 */
export type CommandId =
  | 'view.front'
  | 'view.back'
  | 'view.left'
  | 'view.right'
  | 'view.top'
  | 'view.bottom'
  | 'view.iso'
  | 'view.fit'
  | 'view.projection'
  | 'view.section'
  | 'selection.cancel'
  | 'selection.filter.body'
  | 'selection.filter.face'
  | 'selection.filter.edge'
  | 'selection.filter.vertex'
  | 'panel.left'
  | 'panel.right'
  | 'appearance.theme'
  | 'edit.undo'
  | 'edit.redo'
  | 'tool.measure'
  | 'tool.search'
  | 'help.shortcuts';

export type CommandGroup = 'View' | 'Panels' | 'Appearance' | 'Selection' | 'Edit' | 'Tools' | 'Help';

export interface CommandDef {
  id: CommandId;
  label: string;
  group: CommandGroup;
  /** Key as shown in tooltips and the shortcut sheet, e.g. "F" or "Esc". */
  shortcut?: string;
  /** Normalised key that triggers the command, see keyFromEvent. */
  key?: string;
  /** A chord with Cmd or Ctrl, normalised as in chordFromEvent, for example "mod+z" or "mod+shift+z". */
  chord?: string;
  run(): void;
}

export interface CommandContext {
  store: WorkspaceStoreApi;
  runViewport(command: ViewportCommand): void;
  /** The document's undo and redo. Commands are no-ops for the document when these are not wired. */
  undo(): void;
  redo(): void;
  /** Closes an open feature dialog. Returns true when there was one to close, so Escape does nothing else. */
  cancelDialog?(): boolean;
}

const STANDARD_VIEW_COMMANDS: { id: CommandId; view: StandardView; label: string; key: string }[] = [
  { id: 'view.front', view: 'front', label: 'Front view', key: '1' },
  { id: 'view.back', view: 'back', label: 'Back view', key: '2' },
  { id: 'view.left', view: 'left', label: 'Left view', key: '3' },
  { id: 'view.right', view: 'right', label: 'Right view', key: '4' },
  { id: 'view.top', view: 'top', label: 'Top view', key: '5' },
  { id: 'view.bottom', view: 'bottom', label: 'Bottom view', key: '6' },
  { id: 'view.iso', view: 'iso', label: 'Isometric view', key: '0' },
];

/** Selection filters, each with its key. A toggle changes what the pointer can pick. */
const FILTER_COMMANDS: { id: CommandId; kind: 'body' | 'face' | 'edge' | 'vertex'; label: string; key: string }[] = [
  { id: 'selection.filter.body', kind: 'body', label: 'Body', key: 'b' },
  { id: 'selection.filter.face', kind: 'face', label: 'Face', key: 'a' },
  { id: 'selection.filter.edge', kind: 'edge', label: 'Edge', key: 'e' },
  { id: 'selection.filter.vertex', kind: 'vertex', label: 'Vertex', key: 'v' },
];

export function createCommands(ctx: CommandContext): CommandDef[] {
  const { store, runViewport } = ctx;
  const views: CommandDef[] = STANDARD_VIEW_COMMANDS.map((v) => ({
    id: v.id,
    label: v.label,
    group: 'View' as const,
    shortcut: v.key,
    key: v.key,
    run: () => runViewport({ type: 'view', view: v.view }),
  }));

  return [
    ...views,
    {
      id: 'view.fit',
      label: 'Fit view',
      group: 'View',
      shortcut: 'F',
      key: 'f',
      run: () => runViewport({ type: 'fit' }),
    },
    {
      id: 'view.projection',
      label: 'Toggle perspective / orthographic',
      group: 'View',
      shortcut: 'P',
      key: 'p',
      run: () => store.getState().toggleProjection(),
    },
    {
      id: 'view.section',
      label: 'Section view on or off',
      group: 'View',
      shortcut: 'S',
      key: 's',
      run: () => {
        const s = store.getState();
        s.setSection({ enabled: !s.section.enabled });
      },
    },
    ...FILTER_COMMANDS.map((f) => ({
      id: f.id,
      label: `Select ${f.label.toLowerCase()}s`,
      group: 'Selection' as const,
      shortcut: f.key.toUpperCase(),
      key: f.key,
      run: () => store.getState().toggleSelectionFilter(f.kind),
    })),
    {
      id: 'selection.cancel',
      label: 'Close dialog or clear selection',
      group: 'Selection',
      shortcut: 'Esc',
      key: 'Escape',
      run: () => {
        const s = store.getState();
        if (s.shortcutsOpen) s.setShortcutsOpen(false);
        else if (ctx.cancelDialog?.()) return;
        else s.clearSelection();
      },
    },
    {
      id: 'panel.left',
      label: 'Show or hide feature panel',
      group: 'Panels',
      shortcut: '[',
      key: '[',
      run: () => store.getState().togglePanel('left'),
    },
    {
      id: 'panel.right',
      label: 'Show or hide assistant and properties',
      group: 'Panels',
      shortcut: ']',
      key: ']',
      run: () => store.getState().togglePanel('right'),
    },
    {
      id: 'appearance.theme',
      label: 'Toggle light / dark theme',
      group: 'Appearance',
      shortcut: 'T',
      key: 't',
      run: () => store.getState().toggleTheme(),
    },
    {
      id: 'edit.undo',
      label: 'Undo',
      group: 'Edit',
      shortcut: 'Cmd+Z',
      chord: 'mod+z',
      run: () => ctx.undo(),
    },
    {
      id: 'edit.redo',
      label: 'Redo',
      group: 'Edit',
      shortcut: 'Shift+Cmd+Z',
      chord: 'mod+shift+z',
      run: () => ctx.redo(),
    },
    {
      // Measure (P5-03): read-only. Part modelling only (the run checks it).
      id: 'tool.measure',
      label: 'Measure',
      group: 'Tools',
      shortcut: 'M',
      key: 'm',
      run: () => toggleMeasure(),
    },
    {
      // Tool search (Alt+C). Its key is matched in tool-search/shortcut.ts, by the physical key, so no key is set here.
      id: 'tool.search',
      label: 'Search tools',
      group: 'Tools',
      shortcut: 'Alt+C',
      run: () => {
        const s = store.getState();
        s.setToolSearchOpen(!s.toolSearchOpen);
      },
    },
    {
      id: 'help.shortcuts',
      label: 'Keyboard shortcuts',
      group: 'Help',
      shortcut: '?',
      key: '?',
      run: () => {
        const s = store.getState();
        s.setShortcutsOpen(!s.shortcutsOpen);
      },
    },
  ];
}

export function commandById(commands: readonly CommandDef[], id: CommandId): CommandDef {
  const found = commands.find((c) => c.id === id);
  if (!found) throw new Error(`Unknown command: ${id}`);
  return found;
}

import type { ViewportCommand } from '../viewport/scene-viewport';
import type { StandardView } from '../viewport/camera-math';
import type { WorkspaceStoreApi } from '../state/workspace-store';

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
  | 'selection.cancel'
  | 'panel.left'
  | 'panel.right'
  | 'appearance.theme'
  | 'help.shortcuts';

export type CommandGroup = 'View' | 'Panels' | 'Appearance' | 'Selection' | 'Help';

export interface CommandDef {
  id: CommandId;
  label: string;
  group: CommandGroup;
  /** Key as shown in tooltips and the shortcut sheet, e.g. "F" or "Esc". */
  shortcut?: string;
  /** Normalised key that triggers the command, see keyFromEvent. */
  key?: string;
  run(): void;
}

export interface CommandContext {
  store: WorkspaceStoreApi;
  runViewport(command: ViewportCommand): void;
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
      id: 'selection.cancel',
      label: 'Close dialog or clear selection',
      group: 'Selection',
      shortcut: 'Esc',
      key: 'Escape',
      run: () => {
        const s = store.getState();
        if (s.shortcutsOpen) s.setShortcutsOpen(false);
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

// The tools of part mode, as a catalogue the toolbar reads. Same shape as the sketch catalogue (sketch/tools/catalog.ts):
// a label, a short visible text, a shortcut, a group and a help sentence, plus what the tool does and when it is off.
// Undo and redo come from the app commands, so the menu, the shortcuts and the toolbar cannot disagree.
import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { openFeatureDialog, pickKindOf } from '../features/dialogs/dialog-session';
import type { DialogKind } from '../modelling/feature-forms';
import type { IconName } from '../ui/Icon';
import { startSketch } from './start-sketch';

/**
 * The Sketch button stays out of the catalogue until startSketch is implemented. Set this to true in the mission that
 * connects sketching, so that no button ships before it works.
 */
export const SKETCH_TOOL_AVAILABLE = false;

/** What the toolbar knows that decides whether a tool is off. */
export interface PartToolState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** A feature dialog or a preview is open. Feature tools wait until it closes. */
  readonly locked: boolean;
  readonly busy: boolean;
}

export type PartToolGroup = 'history' | 'sketch' | 'features' | 'edges';

export interface PartTool {
  readonly id: string;
  /** The accessible name, e.g. "New extrude". */
  readonly label: string;
  /** The short word shown next to the icon. */
  readonly text: string;
  readonly icon: IconName;
  readonly group: PartToolGroup;
  readonly testId: string;
  readonly shortcut?: string;
  readonly help: string;
  readonly disabled: (s: PartToolState) => boolean;
  readonly run: () => void;
}

function featureTool(kind: DialogKind, text: string, help: string): PartTool {
  return {
    id: kind,
    label: `New ${kind}`,
    text,
    icon: kind,
    group: kind === 'extrude' || kind === 'revolve' ? 'features' : 'edges',
    testId: `new-${kind}`,
    help,
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind }, pickKindOf(kind)),
  };
}

/** Every part tool, in toolbar order. Tools that are not available in this build are left out. */
export function partTools(): readonly PartTool[] {
  const undo = commandById(appCommands, 'edit.undo');
  const redo = commandById(appCommands, 'edit.redo');
  const all: PartTool[] = [
    {
      id: 'undo',
      label: undo.label,
      text: 'Undo',
      icon: 'undo',
      group: 'history',
      testId: 'undo-button',
      shortcut: undo.shortcut,
      help: 'Undo the last change.',
      disabled: (s) => !s.canUndo,
      run: () => undo.run(),
    },
    {
      id: 'redo',
      label: redo.label,
      text: 'Redo',
      icon: 'redo',
      group: 'history',
      testId: 'redo-button',
      shortcut: redo.shortcut,
      help: 'Redo the change that was undone.',
      disabled: (s) => !s.canRedo,
      run: () => redo.run(),
    },
    {
      id: 'sketch',
      label: 'Sketch',
      text: 'Sketch',
      icon: 'sketch',
      group: 'sketch',
      testId: 'sketch-button',
      shortcut: 'Shift+S',
      help: 'Draw a sketch on a plane or a flat face.',
      disabled: (s) => s.locked || s.busy,
      run: () => startSketch(),
    },
    featureTool('extrude', 'Extrude', 'Extrude a closed sketch region into a body, or add it to one.'),
    featureTool('revolve', 'Revolve', 'Turn a closed sketch region around a line of its sketch.'),
    featureTool('fillet', 'Fillet', 'Round the picked edges with a radius.'),
    featureTool('chamfer', 'Chamfer', 'Cut the picked edges at a straight bevel.'),
    featureTool('shell', 'Shell', 'Hollow a body, leaving open the picked faces.'),
  ];
  return all.filter((t) => t.id !== 'sketch' || SKETCH_TOOL_AVAILABLE);
}

// The tools of part mode, as a catalogue the toolbar reads. Same shape as the sketch catalogue (sketch/tools/catalog.ts):
// a label, a short visible text, a shortcut, a group and a help sentence, plus what the tool does and when it is off.
// Undo and redo come from the app commands, so the menu, the shortcuts and the toolbar cannot disagree.
import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { openFeatureDialog, openPlaneDialog, pickKindOf } from '../features/dialogs/dialog-session';
import type { DialogKind } from '../modelling/feature-forms';
import type { CombineOp } from '../modelling/combine-forms';
import type { IconName } from '../ui/Icon';
import { startSketch } from './start-sketch';
import { toggleMeasure } from '../measure/measure-controller';

/** What the toolbar knows that decides whether a tool is off. */
export interface PartToolState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** A feature dialog or a preview is open. Feature tools wait until it closes. */
  readonly locked: boolean;
  readonly busy: boolean;
  /** Measure is on (P5-03b): its button is shown pressed. */
  readonly measuring?: boolean;
}

export type PartToolGroup = 'history' | 'sketch' | 'features' | 'edges' | 'inspect';

/** One method of a split tool (the arrow beside the button): it has its own label, help and run. */
export interface PartToolMethod {
  readonly id: string;
  readonly label: string;
  readonly help: string;
  readonly testId: string;
  readonly run: () => void;
}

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
  /** Shown pressed (aria-pressed) while the tool's mode is on. */
  readonly pressed?: (s: PartToolState) => boolean;
  readonly run: () => void;
  /** A split tool: the button runs the first method, and the arrow beside it lists them all. */
  readonly methods?: readonly PartToolMethod[];
}

/** A mirror reflects a feature or the whole part in an origin plane or a flat face. */
/** Measure (P5-03): read-only. On: picks in the view; off: nothing. The M key does the same. */
function measureTool(): PartTool {
  return {
    id: 'measure',
    label: 'Measure',
    text: 'Measure',
    icon: 'measure',
    group: 'inspect',
    testId: 'measure-tool',
    shortcut: 'M',
    help: 'Click a face, an edge or a vertex, then a second one: the distance or angle between them. Nothing is changed.',
    disabled: (s) => s.locked || s.busy,
    pressed: (s) => s.measuring === true,
    run: () => toggleMeasure(),
  };
}

function mirrorTool(): PartTool {
  return {
    id: 'mirror',
    label: 'New mirror',
    text: 'Mirror',
    icon: 'mirror',
    group: 'features',
    testId: 'new-mirror',
    help: 'Reflect a feature or the whole part in an origin plane or a flat face.',
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind: 'mirror' }, pickKindOf('mirror')),
  };
}

/** A combine joins, subtracts or intersects bodies: one split button, three methods. */
function combineTool(): PartTool {
  const open = (op: CombineOp) => () => openFeatureDialog({ mode: 'create', kind: 'boolean', method: op }, pickKindOf('boolean'));
  return {
    id: 'boolean',
    label: 'New combine',
    text: 'Combine',
    icon: 'boolean',
    group: 'features',
    testId: 'new-combine',
    help: 'Join, subtract or intersect bodies: pick the main body and the tool bodies.',
    disabled: (s) => s.locked || s.busy,
    run: open('union'),
    methods: [
      { id: 'union', label: 'Join', help: 'The main body and the tool bodies become one body.', testId: 'new-combine-join', run: open('union') },
      { id: 'subtract', label: 'Subtract', help: 'The tool bodies are cut out of the main body.', testId: 'new-combine-subtract', run: open('subtract') },
      { id: 'intersect', label: 'Intersect', help: 'Only the volume the main body and the tool bodies share is kept.', testId: 'new-combine-intersect', run: open('intersect') },
    ],
  };
}

/** A pattern repeats holes or extrudes: linear (a row) or circular (around an axis). One split button, two methods. */
function patternTool(): PartTool {
  const open = (method: 'linear' | 'circular') => () => openFeatureDialog({ mode: 'create', kind: 'pattern', method }, pickKindOf('pattern'));
  return {
    id: 'pattern',
    label: 'New pattern',
    text: 'Pattern',
    icon: 'pattern',
    group: 'features',
    testId: 'new-pattern',
    help: 'Repeat holes or extrudes in a row, or around an axis.',
    disabled: (s) => s.locked || s.busy,
    run: open('linear'),
    methods: [
      { id: 'linear', label: 'Linear pattern', help: 'Copies in a row: a count and a spacing along a direction.', testId: 'new-pattern-linear', run: open('linear') },
      { id: 'circular', label: 'Circular pattern', help: 'Copies around an axis: a count and an angle, or a full circle.', testId: 'new-pattern-circular', run: open('circular') },
    ],
  };
}

function featureTool(kind: DialogKind, text: string, help: string): PartTool {
  return {
    id: kind,
    label: `New ${kind}`,
    text,
    icon: kind,
    group: kind === 'extrude' || kind === 'revolve' || kind === 'hole' ? 'features' : 'edges',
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
      id: 'sketch',
      label: 'Sketch',
      text: 'Sketch',
      icon: 'sketch',
      group: 'sketch',
      testId: 'sketch-start',
      shortcut: 'Shift+S',
      help: 'Draw a sketch on a plane or a flat face.',
      disabled: (s) => s.locked || s.busy,
      run: () => startSketch(),
    },
    {
      id: 'plane',
      label: 'New plane',
      text: 'Plane',
      icon: 'plane',
      group: 'sketch',
      testId: 'new-plane',
      help: 'Add a plane at a distance from an origin plane, an offset plane or a flat face.',
      disabled: (s) => s.locked || s.busy,
      run: () => openPlaneDialog({ mode: 'create' }),
    },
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
    featureTool('extrude', 'Extrude', 'Extrude a closed sketch region into a body, or add it to one.'),
    featureTool('revolve', 'Revolve', 'Turn a closed sketch region around a line of its sketch.'),
    featureTool('hole', 'Hole', 'Drill holes at sketch points: simple, counterbored or countersunk, from a screw size or a diameter.'),
    patternTool(),
    mirrorTool(),
    combineTool(),
    featureTool('fillet', 'Fillet', 'Round the picked edges with a radius.'),
    featureTool('chamfer', 'Chamfer', 'Cut the picked edges at a straight bevel.'),
    featureTool('shell', 'Shell', 'Hollow a body, leaving open the picked faces.'),
    measureTool(),
  ];
  return all;
}

// The tools of part mode, as a catalogue the toolbar reads. Same shape as the sketch catalogue (sketch/tools/catalog.ts):
// a label, a short visible text, a shortcut, a group and a help sentence, plus what the tool does and when it is off.
// Undo and redo come from the app commands, so the menu, the shortcuts and the toolbar cannot disagree.
import { appCommands } from '../commands/app-commands';
import { commandById } from '../commands/commands';
import { openFeatureDialog, openGearsDialog, openJointDialog, openPlaneDialog, pickKindOf } from '../features/dialogs/dialog-session';
import type { DialogKind } from '../modelling/feature-forms';
import type { CombineOp } from '../modelling/combine-forms';
import type { IconName } from '../ui/Icon';
import { startSketch } from './start-sketch';
import { toggleMeasure } from '../measure/measure-controller';
import { pickImportFile } from '../import/import-state';
import { openDrawing } from '../drawing/drawing';
import { openExport } from '../export/export-open';
import { askGuide } from '../motion/motion-store';
import { openSavePart } from '../library/save-part';
import { openPrintCheck } from '../print-check/print-check-controller';

/** What the toolbar knows that decides whether a tool is off. */
export interface PartToolState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** A feature dialog or a preview is open. Feature tools wait until it closes. */
  readonly locked: boolean;
  readonly busy: boolean;
  /** Measure is on (P5-03b): its button is shown pressed. */
  readonly measuring?: boolean;
  /** The model has two parts or more, so there is something to put together. */
  readonly assembly?: boolean;
}

export type PartToolGroup = 'history' | 'sketch' | 'features' | 'assembly' | 'modify' | 'edges' | 'inspect' | 'make';

/** The tools on the bar until the user chooses others. All the rest are one click away, under More. */
export const USUAL_TOOLS: readonly string[] = ['sketch', 'plane', 'undo', 'redo', 'extrude', 'revolve', 'sweep', 'hole', 'text', 'pattern', 'mirror', 'boolean', 'standardPart', 'cable', 'place', 'joint', 'gears', 'move', 'rotate', 'fillet', 'chamfer', 'shell', 'measure', 'print-check', 'drawing', 'guide', 'export'];

/** The name of a part toolbar group, as its accessible name and in tool search. */
export function partGroupName(group: PartToolGroup): string {
  return { history: 'History', sketch: 'Sketch', features: 'Features', assembly: 'Assembly', modify: 'Modify', edges: 'Edge features', inspect: 'Inspect', make: 'Make it' }[group];
}

/** One method of a split tool (the arrow beside the button): it has its own label, help and run. */
export interface PartToolMethod {
  readonly id: string;
  readonly label: string;
  readonly help: string;
  readonly testId: string;
  readonly run: () => void;
  /** Everyday words that find this method in tool search, e.g. "cut" for Subtract. */
  readonly keywords?: readonly string[];
}

export interface PartTool {
  readonly id: string;
  /** The accessible name, e.g. "New extrude". */
  readonly label: string;
  /** The short name of the tool. Not printed on the toolbar (the icon stands alone and the name is the tooltip); tool search shows it as the context. */
  readonly text: string;
  readonly icon: IconName;
  readonly group: PartToolGroup;
  readonly testId: string;
  readonly shortcut?: string;
  readonly help: string;
  readonly disabled: (s: PartToolState) => boolean;
  /** Why the tool cannot be used now, when `disabled` is true. Absent: the reason is worked out from the state. */
  readonly disabledWhy?: (s: PartToolState) => string;
  /** Everyday words that find the tool in tool search, besides its name: "cut" finds Extrude, "round" finds Fillet. */
  readonly keywords?: readonly string[];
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
    keywords: ['ruler', 'distance', 'angle', 'length', 'gauge', 'inspect', 'size'],
    help: 'Click a face, an edge or a vertex, then a second one: the distance or angle between them. Nothing is changed.',
    disabled: (s) => s.locked || s.busy,
    pressed: (s) => s.measuring === true,
    run: () => toggleMeasure(),
  };
}

/** Check for 3D printing (P7-05): the printability checks on the visible parts, in a panel. Read-only, like Measure. */
function printCheckTool(): PartTool {
  return {
    id: 'print-check',
    label: 'Check for 3D printing',
    text: 'Print check',
    icon: 'printcheck',
    group: 'make',
    testId: 'print-check-tool',
    keywords: ['3d print', 'printing', 'printable', 'printability', 'slicer', 'wall thickness', 'thin wall', 'overhang', 'support', 'bed', 'printer', 'hole size', 'validate', 'closed', 'watertight', 'check', 'stl'],
    help: 'Check the visible parts for printing: closed and valid, size against the bed, thin walls, small holes, overhangs and flat bottoms. Nothing is changed.',
    disabled: (s) => s.locked || s.busy,
    run: () => openPrintCheck({ kind: 'visible' }),
  };
}

/** A drawing with sizes: front, top and right view of each visible part, on paper size. Read-only. */
function drawingTool(): PartTool {
  return {
    id: 'drawing',
    label: 'Drawing with sizes',
    text: 'Drawing',
    icon: 'drawing',
    group: 'make',
    testId: 'drawing-tool',
    keywords: ['drawing', 'technical drawing', 'blueprint', 'views', 'front', 'top', 'side', 'dimensions', 'sizes', 'pdf', 'print', 'paper', 'a4', 'svg', '2d', 'sheet', 'workshop'],
    help: 'Draw each visible part from the front, the top and the right with its sizes, on an A4 sheet to print or keep. Nothing is changed.',
    disabled: (s) => s.locked || s.busy,
    run: openDrawing,
  };
}

/** The assembly guide: what to buy, what to make, and how it goes together. */
function guideTool(): PartTool {
  return {
    id: 'guide',
    label: 'Assembly guide',
    text: 'Guide',
    icon: 'steps',
    group: 'make',
    testId: 'guide-tool',
    keywords: ['assembly', 'instructions', 'manual', 'ikea', 'steps', 'step by step', 'bom', 'bill of materials', 'parts list', 'shopping list', 'buy', 'build', 'put together', 'print', 'pdf'],
    help: 'How to put it together, step by step with pictures, with what to buy, what to make and which tools you need. To print or save.',
    disabled: (s) => s.locked || s.busy || s.assembly !== true,
    disabledWhy: (s) => (s.assembly === true ? 'Finish what is open first.' : 'A guide needs two parts or more.'),
    run: askGuide,
  };
}

/** The files for a printer or another program. */
function exportTool(): PartTool {
  return {
    id: 'export',
    label: 'Export for printing',
    text: 'Export',
    icon: 'export',
    group: 'make',
    testId: 'export-tool',
    keywords: ['save as', 'download', 'stl', '3mf', 'step', 'file', 'slicer', 'bambu', '3d print', 'printer', 'share'],
    help: 'Save the part as 3MF or STL for your slicer, or as STEP for another CAD program.',
    disabled: (s) => s.locked || s.busy,
    run: openExport,
  };
}

/** Screws, nuts, washers, bearings and inserts from a shop, put into the holes that are clicked. */
function insertTool(): PartTool {
  return {
    id: 'standardPart',
    label: 'Insert a screw, nut, washer, bearing, brass insert, motor or electronics',
    text: 'Insert',
    icon: 'standardPart',
    group: 'assembly',
    testId: 'new-standard-part',
    keywords: ['screw', 'bolt', 'nut', 'washer', 'bearing', 'brass insert', 'threaded insert', 'heat-set insert', 'fastener', 'hardware', 'standard part', 'bought', 'motor', 'servo', 'stepper', 'NEMA 17', 'SG90', 'library', 'electronics', 'fader', 'slider', 'knob', 'potentiometer', 'encoder', 'button', 'key switch', 'LED', 'screen', 'touchscreen', 'Raspberry Pi', 'Arduino', 'Pico', 'M3', 'M4', 'M5', '608', 'assembly'],
    help: 'Put a real screw, nut, washer, ball bearing or brass insert into the holes you click, or a motor, a control, a screen or a board on a face, with the holes or posts it needs.',
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind: 'standardPart' }, pickKindOf('standardPart')),
  };
}

/** A drawn part goes into the user's own library, for every project. */
function savePartTool(): PartTool {
  return {
    id: 'save-part',
    label: 'Save a part to your library',
    text: 'Save to library',
    icon: 'save-part',
    group: 'assembly',
    testId: 'save-part-tool',
    keywords: ['library', 'own part', 'my parts', 'save', 'reuse', 'standard part', 'custom', 'component', 'lamp holder', 'fitting'],
    help: 'Keep a part that you drew, such as a lamp holder that you measured. You find it again under Insert in every project, with the hole and the screws it needs.',
    disabled: (s) => s.locked || s.busy,
    run: () => void openSavePart(),
  };
}

/** Letters on a face: the sketch and the raised or cut letters in one go. */
function textTool(): PartTool {
  return {
    id: 'text',
    label: 'Text on a face',
    text: 'Text',
    icon: 'text',
    group: 'features',
    testId: 'new-text',
    keywords: ['letters', 'lettering', 'label', 'name', 'words', 'write', 'engrave', 'emboss', 'number', 'font', 'sign', 'badge', 'type'],
    help: 'Click a flat face and type: the words stand out of it, or are cut into it.',
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind: 'text' }, pickKindOf('text')),
  };
}

/** A cable between two faces that are clicked. */
function cableTool(): PartTool {
  return {
    id: 'cable',
    label: 'Run a cable between two faces',
    text: 'Cable',
    icon: 'cable',
    group: 'assembly',
    testId: 'new-cable',
    keywords: ['wire', 'wiring', 'lead', 'cord', 'USB', 'power', 'electronics', 'connect', 'harness'],
    help: 'Click the face where a cable starts and the one where it ends, such as two sockets. Its length is in the parts list.',
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind: 'cable' }, pickKindOf('cable')),
  };
}

/** Two parts that are clicked go together: face on face, and hole on rod. */
function placeTool(): PartTool {
  return {
    id: 'place',
    label: 'Fit two parts together',
    text: 'Place',
    icon: 'place',
    group: 'assembly',
    testId: 'new-place',
    keywords: ['fit', 'mate', 'align', 'join', 'assemble', 'snap', 'touch', 'concentric', 'coaxial', 'put on', 'assembly'],
    help: 'Click a face or a hole on each of two parts, and the first one moves into place on the other.',
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind: 'place' }, pickKindOf('place')),
  };
}

/** How one part moves on another: a line of the program, not a step with a shape. */
function jointTool(): PartTool {
  return {
    id: 'joint',
    label: 'Joint: how a part moves',
    text: 'Joint',
    icon: 'joint',
    group: 'assembly',
    testId: 'new-joint',
    keywords: ['hinge', 'slider', 'slide', 'fixed', 'attach', 'revolute', 'prismatic', 'mate', 'motion', 'move', 'turn', 'gears', 'belt', 'drive', 'assembly'],
    help: 'Let a part turn, slide or move along with another one: click the two parts and the axis, and give it limits.',
    disabled: (s) => s.locked || s.busy,
    run: () => openJointDialog(null),
  };
}

/** Gears, racks, belts and worms, which turn together from the start. */
function gearsTool(): PartTool {
  return {
    id: 'gears',
    label: 'Gears and belts',
    text: 'Gears',
    icon: 'gears',
    group: 'assembly',
    testId: 'new-gears',
    keywords: ['gear', 'gear wheel', 'cog', 'teeth', 'pinion', 'rack', 'pulley', 'belt', 'timing belt', 'GT2', 'worm', 'reduction', 'ratio', 'transmission', 'drive'],
    help: 'Draw two gears, a gear and a rack, two pulleys with a belt, or a worm and its wheel. They fit and turn together at once.',
    disabled: (s) => s.locked || s.busy,
    run: openGearsDialog,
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
    keywords: ['reflect', 'symmetry', 'symmetric', 'flip', 'copy'],
    help: 'Reflect a feature or the whole part in an origin plane or a flat face.',
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind: 'mirror' }, pickKindOf('mirror')),
  };
}

/** A combine joins, subtracts or intersects bodies: one split button, three methods. */
function combineTool(): PartTool {
  const open = (op: CombineOp) => () => openFeatureDialog({ mode: 'create', kind: 'boolean', method: op }, pickKindOf('boolean'));
  const openSplit = () => openFeatureDialog({ mode: 'create', kind: 'split' }, pickKindOf('split'));
  return {
    id: 'boolean',
    label: 'New combine',
    text: 'Combine',
    icon: 'boolean',
    group: 'features',
    testId: 'new-combine',
    keywords: ['join', 'union', 'merge', 'boolean', 'cut', 'subtract', 'intersect', 'add', 'bodies'],
    help: 'Join, subtract or intersect bodies: pick the main body and the tool bodies.',
    disabled: (s) => s.locked || s.busy,
    run: open('union'),
    methods: [
      { id: 'union', label: 'Join', help: 'The main body and the tool bodies become one body.', testId: 'new-combine-join', run: open('union'), keywords: ['union', 'merge', 'add', 'unite', 'join', 'boolean', 'bodies'] },
      { id: 'subtract', label: 'Subtract', help: 'The tool bodies are cut out of the main body.', testId: 'new-combine-subtract', run: open('subtract'), keywords: ['cut', 'remove', 'minus', 'hole', 'subtract', 'boolean', 'bodies'] },
      { id: 'intersect', label: 'Intersect', help: 'Only the volume the main body and the tool bodies share is kept.', testId: 'new-combine-intersect', run: open('intersect'), keywords: ['common', 'overlap', 'shared', 'intersect', 'boolean', 'bodies'] },
      { id: 'split', label: 'Split', help: 'Cut a body in two with a plane, or keep one side of it.', testId: 'new-combine-split', run: openSplit, keywords: ['split', 'cut', 'divide', 'half', 'halve', 'slice', 'section', 'plane', 'two', 'sides'] },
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
    keywords: ['repeat', 'array', 'copies', 'copy', 'row', 'polar'],
    help: 'Repeat holes or extrudes in a row, or around an axis.',
    disabled: (s) => s.locked || s.busy,
    run: open('linear'),
    methods: [
      { id: 'linear', label: 'Linear pattern', help: 'Copies in a row: a count and a spacing along a direction.', testId: 'new-pattern-linear', run: open('linear'), keywords: ['row', 'line', 'linear', 'spacing', 'repeat', 'array', 'copies'] },
      { id: 'circular', label: 'Circular pattern', help: 'Copies around an axis: a count and an angle, or a full circle.', testId: 'new-pattern-circular', run: open('circular'), keywords: ['circle', 'around', 'polar', 'circular', 'radial', 'repeat', 'array', 'copies'] },
    ],
  };
}

/** Sweep, with Loft and Helix in its dropdown: the three that make a curve or a solid along a path (P7-02). */
function sweepTool(): PartTool {
  const open = (kind: 'sweep' | 'loft' | 'helix') => () => openFeatureDialog({ mode: 'create', kind }, pickKindOf(kind));
  return {
    id: 'sweep',
    label: 'New sweep',
    text: 'Sweep',
    icon: 'sweep',
    group: 'features',
    testId: 'new-sweep',
    keywords: ['pipe', 'tube', 'profile', 'rail', 'follow', 'spring', 'coil', 'thread', 'loft', 'helix'],
    help: 'Carry a sketch profile along a path of sketch curves or a helix, or loft between sketch profiles in order.',
    disabled: (s) => s.locked || s.busy,
    run: open('sweep'),
    methods: [
      { id: 'sweep', label: 'Sweep', help: 'A closed profile carried along a path: sketch curves in order, or a helix.', testId: 'new-sweep-sweep', run: open('sweep'), keywords: ['pipe', 'tube', 'follow', 'profile', 'rail'] },
      { id: 'loft', label: 'Loft', help: 'A solid through two or more profiles, in order: smooth or ruled, with an optional end point.', testId: 'new-loft', run: open('loft'), keywords: ['blend', 'transition', 'sections', 'between', 'profiles', 'taper'] },
      { id: 'helix', label: 'Helix', help: 'A helix curve for a sweep path: a radius, a pitch, turns or a height, and a hand.', testId: 'new-helix', run: open('helix'), keywords: ['spring', 'coil', 'screw', 'spiral', 'thread', 'curve'] },
    ],
  };
}

function featureTool(kind: DialogKind, text: string, help: string, keywords: readonly string[] = []): PartTool {
  return {
    id: kind,
    label: `New ${kind}`,
    text,
    icon: kind,
    group: kind === 'extrude' || kind === 'revolve' || kind === 'hole' || kind === 'thread' ? 'features' : 'edges',
    testId: `new-${kind}`,
    keywords,
    help,
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind }, pickKindOf(kind)),
  };
}

/** Move, Rotate and Scale (P8-03): one button each, in the Modify group. Each opens its dialog; the dialog previews and adds the step. */
const TRANSFORM_TOOLS = {
  move: {
    text: 'Move',
    help: 'Move a body by an offset along X, Y and Z. Tick Copy to keep the original and move a new body.',
    keywords: ['translate', 'shift', 'offset', 'position', 'copy', 'slide'],
  },
  rotate: {
    text: 'Rotate',
    help: 'Turn a body about the X, Y or Z axis through the origin, by an angle. Tick Copy to keep the original and turn a new body.',
    keywords: ['turn', 'spin', 'angle', 'axis', 'copy', 'orient'],
  },
  scale: {
    text: 'Scale',
    help: 'Scale a body uniformly by a factor about the model origin. Tick Copy to keep the original and scale a new body.',
    keywords: ['resize', 'size', 'grow', 'shrink', 'factor', 'copy', 'enlarge'],
  },
} as const;

function transformTool(kind: keyof typeof TRANSFORM_TOOLS): PartTool {
  const t = TRANSFORM_TOOLS[kind];
  return {
    id: kind,
    label: `New ${kind}`,
    text: t.text,
    icon: kind,
    group: 'modify',
    testId: `new-${kind}`,
    keywords: t.keywords,
    help: t.help,
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind }, pickKindOf(kind)),
  };
}

/** Thicken, Draft, Rib and Surface (P8-04): one button each, in the Modify group, with the Move, Rotate and Scale buttons. */
const MODIFY_TOOLS = {
  thicken: {
    text: 'Thicken',
    help: 'Give the picked faces of a body a wall, outward or inward, by a thickness.',
    keywords: ['wall', 'offset', 'thick', 'shell', 'grow', 'outward', 'inward'],
  },
  draft: {
    text: 'Draft',
    help: 'Tilt the picked faces of a body by an angle about X, Y or Z, holding them still at a neutral plane.',
    keywords: ['taper', 'tilt', 'angle', 'mould', 'mold', 'pull', 'slope', 'release'],
  },
  rib: {
    text: 'Rib',
    help: 'Add a thin wall along an open chain of sketch curves, joined to a body. Choose the side and the depth.',
    keywords: ['wall', 'web', 'gusset', 'plate', 'stiffener', 'thin', 'join'],
  },
  surface: {
    text: 'Surface',
    help: 'Make a sheet body by extruding a chain of sketch curves, open or closed, by a depth.',
    keywords: ['sheet', 'skin', 'face', 'open', 'closed'],
  },
} as const;

function modifyTool(kind: keyof typeof MODIFY_TOOLS): PartTool {
  const t = MODIFY_TOOLS[kind];
  return {
    id: kind,
    label: `New ${kind}`,
    text: t.text,
    icon: kind,
    group: 'modify',
    testId: `new-${kind}`,
    keywords: t.keywords,
    help: t.help,
    disabled: (s) => s.locked || s.busy,
    run: () => openFeatureDialog({ mode: 'create', kind }, pickKindOf(kind)),
  };
}

/** Imports a STEP, STL or 3MF file as an Import feature. Opens the file picker; a drop on the view does the same. */
function importTool(): PartTool {
  return {
    id: 'import',
    label: 'Import a file',
    text: 'Import',
    icon: 'import',
    group: 'features',
    testId: 'new-import',
    keywords: ['STEP', 'STP', 'STL', '3MF', 'file', 'mesh', 'bring in', 'load', 'drop', 'open file', 'part file', 'cad file'],
    help: 'Bring a STEP, STL or 3MF file into this part as a body. A file dropped on the view does the same.',
    disabled: (s) => s.locked || s.busy,
    run: () => pickImportFile({ kind: 'add' }),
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
      keywords: ['draw', 'profile', 'outline'],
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
      keywords: ['datum', 'offset', 'reference', 'work plane', 'angled'],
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
      keywords: ['back', 'revert', 'previous'],
      help: 'Undo the last change.',
      disabled: (s) => !s.canUndo,
      disabledWhy: () => 'Nothing to undo.',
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
      keywords: ['forward', 'again', 'restore'],
      help: 'Redo the change that was undone.',
      disabled: (s) => !s.canRedo,
      disabledWhy: () => 'Nothing to redo.',
      run: () => redo.run(),
    },
    featureTool('extrude', 'Extrude', 'Extrude a closed sketch region into a body, or add it to one.', ['cut', 'boss', 'pad', 'push', 'pull', 'solid', 'prism']),
    featureTool('revolve', 'Revolve', 'Turn a closed sketch region around a line of its sketch.', ['lathe', 'spin', 'turn', 'rotate', 'axis']),
    sweepTool(),
    featureTool('hole', 'Hole', 'Drill holes at sketch points: simple, counterbored or countersunk, from a screw size or a diameter.', ['drill', 'bore', 'counterbore', 'countersink', 'tap', 'screw']),
    importTool(),
    textTool(),
    featureTool('thread', 'Thread', 'Thread a round face of a rod or a hole: an ISO metric size, drawn as a helix line or cut as a real groove.', ['screw', 'bolt', 'tap', 'M6', 'helix', 'groove']),
    patternTool(),
    mirrorTool(),
    combineTool(),
    insertTool(),
    savePartTool(),
    cableTool(),
    placeTool(),
    jointTool(),
    gearsTool(),
    transformTool('move'),
    transformTool('rotate'),
    transformTool('scale'),
    modifyTool('thicken'),
    modifyTool('draft'),
    modifyTool('rib'),
    modifyTool('surface'),
    featureTool('fillet', 'Fillet', 'Round the picked edges with a radius.', ['round', 'radius', 'blend', 'rounded', 'smooth']),
    featureTool('chamfer', 'Chamfer', 'Cut the picked edges at a straight bevel.', ['bevel', 'corner', 'angle', 'edge']),
    featureTool('shell', 'Shell', 'Hollow a body, leaving open the picked faces.', ['hollow', 'thin', 'wall', 'open', 'thickness']),
    measureTool(),
    printCheckTool(),
    drawingTool(),
    guideTool(),
    exportTool(),
  ];
  return all;
}

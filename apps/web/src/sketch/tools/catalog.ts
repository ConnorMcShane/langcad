/**
 * The sketch tool catalogue: every method with its name, shortcut and help
 * text, the groups the toolbar shows them under, and the factory that builds
 * each tool. The toolbar reads the catalogue, so a method added here appears
 * in its group with its tooltip and shortcut. A group with one method is a
 * plain button; a group with more is a split button with a method menu.
 */
import { ArcCentreTool, ArcTangentTool, ArcThreePointTool } from './arcs';
import { CentreRectangleTool, CornerRectangleTool } from './rectangles';
import { CircleCentreTool, CircleThreePointTool } from './circles';
import { ConstructionTool } from './construction';
import { DimensionTool } from './dimension';
import { LineTool, PointTool } from './point-line';
import { PolygonTool, SlotTool } from './slot-polygon';
import type { ToolContext, ToolKind, SketchTool } from './types';

/** A toolbar group. Its methods are the catalogue entries whose `group` is its id. */
export type ToolGroupId = 'line' | 'rectangle' | 'circle' | 'arc' | 'polygon' | 'slot' | 'point' | 'construction' | 'dimension';

/**
 * Where a group sits on the toolbar. Groups in one section sit together. Each
 * section is separated from the next. Dimension has a section of its own.
 */
// 'constrain' is reserved for the Constraints split button (P3-06). It has no
// groups yet, so nothing is shown for it: no empty buttons.
export type ToolSection = 'draw' | 'modify' | 'dimension' | 'constrain';

export interface ToolGroupInfo {
  readonly id: ToolGroupId;
  /** The group's name, for its menu and its accessible name. */
  readonly label: string;
  readonly section: ToolSection;
}

export interface ToolInfo {
  readonly kind: ToolKind;
  /** The method's full name, in its menu, the tooltip and the status bar. */
  readonly label: string;
  /** A short name, for the text under the icon on the toolbar. */
  readonly short: string;
  /** Key without modifiers, lower case. */
  readonly key: string;
  readonly shift: boolean;
  /** Shown in the tooltip and the menu, for example "Shift+R". */
  readonly shortcut: string;
  readonly group: ToolGroupId;
  readonly help: string;
}

/** The toolbar's groups, in order. The order of the list is the order on the toolbar. */
export const TOOL_GROUPS: readonly ToolGroupInfo[] = [
  { id: 'line', label: 'Line', section: 'draw' },
  { id: 'rectangle', label: 'Rectangle', section: 'draw' },
  { id: 'circle', label: 'Circle', section: 'draw' },
  { id: 'arc', label: 'Arc', section: 'draw' },
  { id: 'polygon', label: 'Polygon', section: 'draw' },
  { id: 'slot', label: 'Slot', section: 'draw' },
  { id: 'point', label: 'Point', section: 'draw' },
  { id: 'construction', label: 'Construction', section: 'modify' },
  { id: 'dimension', label: 'Dimension', section: 'dimension' },
];

export const TOOL_CATALOG: readonly ToolInfo[] = [
  { kind: 'point', label: 'Point', short: 'Point', key: 'p', shift: false, shortcut: 'P', group: 'point', help: 'Place single points. Type X and Y for exact coordinates.' },
  { kind: 'line', label: 'Line', short: 'Line', key: 'l', shift: false, shortcut: 'L', group: 'line', help: 'Draw connected lines. Each click ends a segment. Enter or double-click finishes.' },
  { kind: 'polyline', label: 'Closed chain', short: 'Chain', key: 'y', shift: false, shortcut: 'Y', group: 'line', help: 'Draw a chain of lines. It closes when its last line returns to the first point.' },
  { kind: 'rectangleCorner', label: 'Corner rectangle', short: 'Corner', key: 'r', shift: false, shortcut: 'R', group: 'rectangle', help: 'Draw a rectangle from one corner to the opposite corner. Type Width and Height.' },
  { kind: 'rectangleCentre', label: 'Centre rectangle', short: 'Centre', key: 'r', shift: true, shortcut: 'Shift+R', group: 'rectangle', help: 'Draw a rectangle from its centre. Type Width and Height.' },
  { kind: 'circleCentre', label: 'Circle, centre point', short: 'Centre', key: 'c', shift: false, shortcut: 'C', group: 'circle', help: 'Draw a circle from its centre and radius. Type a radius for an exact size.' },
  { kind: 'circleThreePoint', label: 'Circle, three points', short: '3 points', key: 'c', shift: true, shortcut: 'Shift+C', group: 'circle', help: 'Draw a circle through three points.' },
  { kind: 'arcThreePoint', label: 'Arc, three points', short: '3 points', key: 'a', shift: false, shortcut: 'A', group: 'arc', help: 'Draw an arc from its start, its end and a point it passes through.' },
  { kind: 'arcCentre', label: 'Arc, centre point', short: 'Centre', key: 'a', shift: true, shortcut: 'Shift+A', group: 'arc', help: 'Draw an arc from its centre, start and end (counter-clockwise).' },
  { kind: 'arcTangent', label: 'Tangent arc', short: 'Tangent', key: 't', shift: false, shortcut: 'T', group: 'arc', help: 'Draw an arc that continues tangentially from the end of a line.' },
  { kind: 'polygon', label: 'Regular polygon', short: 'Polygon', key: 'g', shift: false, shortcut: 'G', group: 'polygon', help: 'Draw a regular polygon from its centre and a vertex. Type Sides and Radius.' },
  { kind: 'slot', label: 'Slot', short: 'Slot', key: 's', shift: false, shortcut: 'S', group: 'slot', help: 'Draw a slot from two end centres and a width. Its sides are tangent to the ends.' },
  { kind: 'construction', label: 'Construction', short: 'Construction', key: 'x', shift: false, shortcut: 'X', group: 'construction', help: 'Click geometry to switch it between construction and normal. Construction geometry guides but is not used for profiles.' },
  {
    kind: 'dimension',
    label: 'Dimension',
    short: 'Dimension',
    key: 'd',
    shift: false,
    shortcut: 'D',
    group: 'dimension',
    help: 'Dimension existing geometry: a line for its length, two points for their distance, a circle for its diameter, an arc for its radius, or two lines for the angle between them.',
  },
];

export function toolInfo(kind: ToolKind): ToolInfo {
  const info = TOOL_CATALOG.find((t) => t.kind === kind);
  if (!info) throw new Error(`Unknown sketch tool ${kind}`);
  return info;
}

/** The methods of one group, in catalogue order. */
export function methodsOf(group: ToolGroupId): readonly ToolInfo[] {
  return TOOL_CATALOG.filter((t) => t.group === group);
}

/** The tool a key press selects, or null. */
export function toolForKey(key: string, shiftKey: boolean): ToolKind | null {
  const k = key.toLowerCase();
  const hit = TOOL_CATALOG.find((t) => t.key === k && t.shift === shiftKey);
  return hit ? hit.kind : null;
}

export function createTool(kind: ToolKind, ctx: ToolContext): SketchTool {
  switch (kind) {
    case 'point':
      return new PointTool(ctx);
    case 'line':
      return new LineTool(ctx, false);
    case 'polyline':
      return new LineTool(ctx, true);
    case 'rectangleCorner':
      return new CornerRectangleTool(ctx);
    case 'rectangleCentre':
      return new CentreRectangleTool(ctx);
    case 'circleCentre':
      return new CircleCentreTool(ctx);
    case 'circleThreePoint':
      return new CircleThreePointTool(ctx);
    case 'arcThreePoint':
      return new ArcThreePointTool(ctx);
    case 'arcCentre':
      return new ArcCentreTool(ctx);
    case 'arcTangent':
      return new ArcTangentTool(ctx);
    case 'slot':
      return new SlotTool(ctx);
    case 'polygon':
      return new PolygonTool(ctx);
    case 'construction':
      return new ConstructionTool(ctx);
    case 'dimension':
      return new DimensionTool(ctx);
  }
}

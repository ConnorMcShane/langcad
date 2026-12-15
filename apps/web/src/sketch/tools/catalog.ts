/**
 * The sketch tool catalogue: names, shortcuts and help text, plus the factory
 * that builds each tool. The toolbar reads the catalogue, so a tool added here
 * appears with its tooltip and shortcut.
 */
import { ArcCentreTool, ArcTangentTool, ArcThreePointTool } from './arcs';
import { CentreRectangleTool, CornerRectangleTool } from './rectangles';
import { CircleCentreTool, CircleThreePointTool } from './circles';
import { ConstructionTool } from './construction';
import { LineTool, PointTool } from './point-line';
import { PolygonTool, SlotTool } from './slot-polygon';
import type { ToolContext, ToolKind, SketchTool } from './types';

export interface ToolInfo {
  readonly kind: ToolKind;
  readonly label: string;
  /** Key without modifiers, lower case. */
  readonly key: string;
  readonly shift: boolean;
  /** Shown in the tooltip, for example "Shift+R". */
  readonly shortcut: string;
  readonly group: 'points' | 'curves' | 'shapes' | 'arcs' | 'modify';
  readonly help: string;
}

export const TOOL_CATALOG: readonly ToolInfo[] = [
  { kind: 'point', label: 'Point', key: 'p', shift: false, shortcut: 'P', group: 'points', help: 'Place single points. Type X and Y for exact coordinates.' },
  { kind: 'line', label: 'Line', key: 'l', shift: false, shortcut: 'L', group: 'curves', help: 'Draw connected lines. Each click ends a segment. Enter or double-click finishes.' },
  { kind: 'polyline', label: 'Polyline', key: 'y', shift: false, shortcut: 'Y', group: 'curves', help: 'Draw a chain of lines that closes when it returns to its first point.' },
  { kind: 'rectangleCorner', label: 'Corner rectangle', key: 'r', shift: false, shortcut: 'R', group: 'shapes', help: 'Draw a rectangle from one corner to the opposite corner. Type Width and Height.' },
  { kind: 'rectangleCentre', label: 'Centre rectangle', key: 'r', shift: true, shortcut: 'Shift+R', group: 'shapes', help: 'Draw a rectangle from its centre. Type Width and Height.' },
  { kind: 'circleCentre', label: 'Circle', key: 'c', shift: false, shortcut: 'C', group: 'shapes', help: 'Draw a circle from its centre and radius. Type a radius for an exact size.' },
  { kind: 'circleThreePoint', label: 'Circle, three points', key: 'c', shift: true, shortcut: 'Shift+C', group: 'shapes', help: 'Draw a circle through three points.' },
  { kind: 'arcThreePoint', label: 'Arc, three points', key: 'a', shift: false, shortcut: 'A', group: 'arcs', help: 'Draw an arc from its start, its end and a point it passes through.' },
  { kind: 'arcCentre', label: 'Arc, centre point', key: 'a', shift: true, shortcut: 'Shift+A', group: 'arcs', help: 'Draw an arc from its centre, start and end (counter-clockwise).' },
  { kind: 'arcTangent', label: 'Tangent arc', key: 't', shift: false, shortcut: 'T', group: 'arcs', help: 'Draw an arc that continues tangentially from the end of a line.' },
  { kind: 'slot', label: 'Slot', key: 's', shift: false, shortcut: 'S', group: 'shapes', help: 'Draw a slot from two end centres and a width. Its sides are tangent to the ends.' },
  { kind: 'polygon', label: 'Regular polygon', key: 'g', shift: false, shortcut: 'G', group: 'shapes', help: 'Draw a regular polygon from its centre and a vertex. Type Sides and Radius.' },
  { kind: 'construction', label: 'Construction', key: 'x', shift: false, shortcut: 'X', group: 'modify', help: 'Click geometry to switch it between construction and normal. Construction geometry guides but is not used for profiles.' },
];

export function toolInfo(kind: ToolKind): ToolInfo {
  const info = TOOL_CATALOG.find((t) => t.kind === kind);
  if (!info) throw new Error(`Unknown sketch tool ${kind}`);
  return info;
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
  }
}

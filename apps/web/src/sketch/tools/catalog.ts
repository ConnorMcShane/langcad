/**
 * The sketch tool catalogue: every method with its name, shortcut and help
 * text, the groups the toolbar shows them under, and the factory that builds
 * each tool. The toolbar reads the catalogue, so a method added here appears
 * in its group with its tooltip and shortcut. A group with one method is a
 * plain button; a group with more is a split button with a method menu.
 */
import { ArcCentreTool, ArcTangentTool, ArcThreePointTool } from './arcs';
import { CentreRectangleTool, CornerRectangleTool } from './rectangles';
import { RoundedRectangleTool } from './rounded-rectangles';
import { CircleCentreTool, CircleThreePointTool } from './circles';
import { EllipseTool } from './ellipse';
import { ConstructionTool } from './construction';
import { ConstraintTool } from './constraint';
import { DimensionTool } from './dimension';
import { LineTool, PointTool } from './point-line';
import { SplineTool } from './spline-tool';
import { TextTool } from './text-tool';
import { ExtendTool } from './extend-tool';
import { CornerTool } from './corner-tool';
import { TrimTool } from './trim-tool';
import { CopyEdgesTool } from './copy-edges';
import { OffsetTool } from './offset-tool';
import { MirrorTool } from './mirror-tool';
import { PatternTool } from './pattern-tool';
import { CircularPatternTool } from './circular-pattern-tool';
import { PolygonTool, SlotTool } from './slot-polygon';
import type { ToolContext, ToolKind, SketchTool } from './types';

/** A toolbar group. Its methods are the catalogue entries whose `group` is its id. */
export type ToolGroupId =
  | 'line'
  | 'rectangle'
  | 'circle'
  | 'ellipse'
  | 'arc'
  | 'polygon'
  | 'slot'
  | 'point'
  | 'construction'
  | 'copy'
  | 'modify'
  | 'corner'
  | 'offset'
  | 'mirror'
  | 'pattern'
  | 'dimension'
  | 'constraints';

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
  /** Shows the current method's short name on the main button, not the group name: the tool itself, as in Onshape. */
  readonly showMethod?: boolean;
  /** Shows a method menu even when the group has one method, so the menu can grow (the Pattern group). */
  readonly menu?: boolean;
}

export interface ToolInfo {
  readonly kind: ToolKind;
  /** The method's full name, in its menu, the tooltip and the status bar. */
  readonly label: string;
  /** A short name, for the text under the icon on the toolbar. */
  readonly short: string;
  /** The method's name within its group, lower case, for tooltips such as "Rectangle: centre". */
  readonly method?: string;
  /** Key without modifiers, lower case. Absent when the method has no keyboard shortcut. */
  readonly key?: string;
  readonly shift: boolean;
  /** Shown in the tooltip and the menu, for example "Shift+R". Absent with `key`. */
  readonly shortcut?: string;
  readonly group: ToolGroupId;
  /** Everyday words that find the method in tool search, besides its name: "bevel" finds Chamfer. */
  readonly keywords?: readonly string[];
  readonly help: string;
}

/** The toolbar's groups, in order. The order of the list is the order on the toolbar. */
export const TOOL_GROUPS: readonly ToolGroupInfo[] = [
  { id: 'line', label: 'Line', section: 'draw' },
  { id: 'rectangle', label: 'Rectangle', section: 'draw' },
  { id: 'circle', label: 'Circle', section: 'draw' },
  { id: 'ellipse', label: 'Ellipse', section: 'draw' },
  { id: 'arc', label: 'Arc', section: 'draw' },
  { id: 'polygon', label: 'Polygon', section: 'draw' },
  { id: 'slot', label: 'Slot', section: 'draw' },
  { id: 'point', label: 'Point', section: 'draw' },
  { id: 'modify', label: 'Modify', section: 'modify', showMethod: true },
  { id: 'corner', label: 'Fillet', section: 'modify', showMethod: true },
  { id: 'offset', label: 'Offset', section: 'modify' },
  { id: 'mirror', label: 'Mirror', section: 'modify' },
  { id: 'pattern', label: 'Pattern', section: 'modify', menu: true },
  { id: 'construction', label: 'Construction', section: 'modify' },
  { id: 'copy', label: 'Copy edges', section: 'modify' },
  { id: 'dimension', label: 'Dimension', section: 'dimension' },
  { id: 'constraints', label: 'Constraints', section: 'constrain' },
];

export const TOOL_CATALOG: readonly ToolInfo[] = [
  { kind: 'point', keywords: ['dot', 'place', 'vertex'], label: 'Point', short: 'Point', key: 'p', shift: false, shortcut: 'P', group: 'point', help: 'Place single points. Type X and Y for exact coordinates.' },
  { kind: 'line', keywords: ['segment', 'draw', 'edge'], method: 'line', label: 'Line', short: 'Line', key: 'l', shift: false, shortcut: 'L', group: 'line', help: 'Draw connected lines. Each click ends a segment. Enter or double-click finishes.' },
  { kind: 'polyline', keywords: ['chain', 'polyline', 'connected', 'path'], method: 'closed chain', label: 'Closed chain', short: 'Chain', key: 'y', shift: false, shortcut: 'Y', group: 'line', help: 'Draw a chain of lines. It closes when its last line returns to the first point.' },
  { kind: 'spline', keywords: ['curve', 'freeform', 'smooth'], method: 'spline', label: 'Spline', short: 'Spline', key: 's', shift: true, shortcut: 'Shift+S', group: 'line', help: 'Draw a smooth curve through the points you click. Press Enter or double-click to finish.' },
  { kind: 'text', keywords: ['lettering', 'label', 'engrave', 'font'], method: 'text', label: 'Text', short: 'Text', shift: false, group: 'line', help: 'Click where the text starts, type one line, then press Enter. A number typed before the click is the height of its capitals; Tab changes it while you type. Extrude raises or engraves it.' },
  { kind: 'rectangleCorner', keywords: ['box', 'square', 'rect', 'rectangle'], method: 'corner', label: 'Corner rectangle', short: 'Corner', key: 'r', shift: false, shortcut: 'R', group: 'rectangle', help: 'Draw a rectangle from one corner to the opposite corner. Type Width and Height.' },
  { kind: 'rectangleCentre', keywords: ['box', 'square', 'rect', 'rectangle', 'centred'], method: 'centre', label: 'Centre rectangle', short: 'Centre', key: 'r', shift: true, shortcut: 'Shift+R', group: 'rectangle', help: 'Draw a rectangle from its centre. Type Width and Height.' },
  { kind: 'rectangleRounded', keywords: ['rounded', 'rounded rectangle', 'fillet', 'corner radius', 'round corners', 'filleted', 'radius'], method: 'rounded', label: 'Rounded rectangle', short: 'Rounded', key: 'b', shift: true, shortcut: 'Shift+B', group: 'rectangle', help: 'Draw a rectangle with rounded corners. Click two opposite corners, then set one radius for all four by moving the pointer or typing it. Type Width, Height and Radius for exact sizes.' },
  { kind: 'circleCentre', keywords: ['ring', 'round', 'disc', 'circle'], method: 'centre', label: 'Circle, centre point', short: 'Centre', key: 'c', shift: false, shortcut: 'C', group: 'circle', help: 'Draw a circle from its centre and radius. Type a radius for an exact size.' },
  { kind: 'ellipse', keywords: ['oval', 'ellipse', 'elliptical', 'axis'], method: 'centre', label: 'Ellipse, centre and axes', short: 'Ellipse', shift: false, group: 'ellipse', help: 'Draw an ellipse: click the centre, the end of the major axis, then a point that sets the minor radius across that axis. Constraints on an ellipse are not available yet.' },
  { kind: 'circleThreePoint', keywords: ['ring', 'round', 'through', 'circle'], method: '3 points', label: 'Circle, three points', short: '3 points', key: 'c', shift: true, shortcut: 'Shift+C', group: 'circle', help: 'Draw a circle through three points.' },
  { kind: 'arcThreePoint', keywords: ['curve', 'bow', 'arc'], method: '3 points', label: 'Arc, three points', short: '3 points', key: 'a', shift: false, shortcut: 'A', group: 'arc', help: 'Draw an arc from its start, its end and a point it passes through.' },
  { kind: 'arcCentre', keywords: ['curve', 'bow', 'arc'], method: 'centre', label: 'Arc, centre point', short: 'Centre', key: 'a', shift: true, shortcut: 'Shift+A', group: 'arc', help: 'Draw an arc from its centre, start and end (counter-clockwise).' },
  { kind: 'arcTangent', keywords: ['curve', 'continue', 'arc'], method: 'tangent', label: 'Tangent arc', short: 'Tangent', key: 't', shift: false, shortcut: 'T', group: 'arc', help: 'Draw an arc that continues tangentially from the end of a line.' },
  { kind: 'polygon', keywords: ['hexagon', 'triangle', 'pentagon', 'sides', 'regular', 'square'], label: 'Regular polygon', short: 'Polygon', key: 'g', shift: false, shortcut: 'G', group: 'polygon', help: 'Draw a regular polygon from its centre and a vertex. Type Sides and Radius.' },
  { kind: 'slot', keywords: ['obround', 'stadium', 'rounded', 'oval'], label: 'Slot', short: 'Slot', key: 's', shift: false, shortcut: 'S', group: 'slot', help: 'Draw a slot from two end centres and a width. Its sides are tangent to the ends.' },
  { kind: 'trim', keywords: ['cut', 'erase', 'delete', 'remove', 'clip'], method: 'trim', label: 'Trim', short: 'Trim', key: 'e', shift: false, shortcut: 'E', group: 'modify', help: 'Remove a piece of a line, arc or circle, cut at the crossings with other geometry. Drag across several pieces to remove them all.' },
  { kind: 'offset', keywords: ['copy', 'parallel', 'distance', 'outline'], method: 'offset', label: 'Offset', short: 'Offset', key: 'o', shift: true, shortcut: 'Shift+O', group: 'offset', help: 'Copy a line, copied body edge, arc or closed outline at a distance you type, on the side the pointer is on. Click it, move to the side, type the distance (a number, a name or a formula) and press Enter. The copies follow the originals; one distance is edited for all of them.' },
  { kind: 'mirror', keywords: ['reflect', 'symmetric', 'flip'], label: 'Mirror', short: 'Mirror', key: 'm', shift: true, shortcut: 'Shift+M', group: 'mirror', help: 'Copy picked points, lines, circles and arcs across a line. Click the geometry (each click toggles it), press Enter, then click the line to mirror about. The copies stay symmetric with their originals.' },
  { kind: 'patternLinear', method: 'linear', label: 'Linear pattern', short: 'Linear', key: 'p', shift: true, shortcut: 'Shift+P', group: 'pattern', keywords: ['array', 'repeat', 'copy', 'holes', 'row', 'grid', 'spacing', 'duplicate', 'step'], help: 'Copy picked points and circles in a row, in one or two directions. Click the holes (each click toggles one), press Enter, then choose the direction: click a line, or press H or V. Type the count (the original counts, so 5 makes four copies) and the spacing in mm; Count 2 and Spacing 2 add a second direction. Enter makes the pattern in one step; the count is fixed after Enter.' },
  { kind: 'patternCircular', method: 'circular', label: 'Circular pattern', short: 'Circular', key: 'g', shift: true, shortcut: 'Shift+G', group: 'pattern', keywords: ['polar', 'ring', 'circle', 'bolt circle', 'radial', 'rotate', 'round', 'array', 'holes'], help: 'Copy picked points and circles round a centre point. Click the holes (each click toggles one), press Enter, click the centre point, then type the count (the original counts) and the angle in degrees: 360 for a full circle, less for part of one. Enter makes the pattern in one step; the count is fixed after Enter.' },
  { kind: 'fillet', keywords: ['round', 'radius', 'corner', 'blend', 'rounded'], method: 'fillet', label: 'Fillet', short: 'Fillet', key: 'f', shift: false, shortcut: 'F', group: 'corner', help: 'Round a corner, or several with one radius.' },
  { kind: 'chamfer', keywords: ['bevel', 'corner', 'cut corner'], method: 'chamfer', label: 'Chamfer', short: 'Chamfer', key: 'f', shift: true, shortcut: 'Shift+F', group: 'corner', help: 'Cut a corner straight, or several with one length.' },
  { kind: 'extend', keywords: ['lengthen', 'stretch', 'grow', 'extend'], method: 'extend', label: 'Extend', short: 'Extend', key: 'e', shift: true, shortcut: 'Shift+E', group: 'modify', help: 'Lengthen the end of a line or arc nearest the pointer, up to the next curve it meets.' },
  { kind: 'copyEdges', keywords: ['copy', 'project', 'project edge', 'edge', 'reference', 'copied line', 'body edge', 'outline'], label: 'Copy edges', short: 'Copy edges', key: 'v', shift: false, shortcut: 'V', group: 'copy', help: 'Copy straight edges of the body into this sketch. Click an edge in the view and it becomes a sketch line that follows the edge. Curved edges cannot be copied yet.' },
  { kind: 'construction', keywords: ['guide', 'helper', 'reference', 'centre line', 'construction'], label: 'Construction', short: 'Construction', key: 'x', shift: false, shortcut: 'X', group: 'construction', help: 'Click geometry to switch it between construction and normal. Construction geometry guides but is not used for profiles.' },
  {
    kind: 'dimension',
    keywords: ['size', 'measure', 'length', 'distance', 'angle', 'radius', 'diameter'],
    label: 'Dimension',
    short: 'Dimension',
    key: 'd',
    shift: false,
    shortcut: 'D',
    group: 'dimension',
    help: 'Dimension existing geometry: a line for its length, two points for their distance, a circle for its diameter, an arc for its radius, or two lines for the angle between them.',
  },
  { kind: 'coincident', keywords: ['join', 'touch', 'same point', 'connect', 'coincide'], label: 'Coincident', short: 'Coincident', key: 'o', shift: false, shortcut: 'O', group: 'constraints', help: 'Join two points, or the end of a line, into one place. Pick a point, then a second point.' },
  { kind: 'pointOnCurve', keywords: ['on', 'lie', 'point on line', 'on curve'], label: 'Point on curve', short: 'On curve', shift: false, group: 'constraints', help: 'Put a point on a line, a circle or an arc. Pick the point (or the end of a line), then the line, circle or arc.' },
  { kind: 'horizontal', keywords: ['level', 'flat', 'horizontal'], label: 'Horizontal', short: 'Horizontal', key: 'h', shift: false, shortcut: 'H', group: 'constraints', help: 'Make a line horizontal. Pick the line.' },
  { kind: 'vertical', keywords: ['upright', 'plumb', 'vertical'], label: 'Vertical', short: 'Vertical', key: 'i', shift: false, shortcut: 'I', group: 'constraints', help: 'Make a line vertical. Pick the line.' },
  { kind: 'parallel', keywords: ['same direction', 'parallel'], label: 'Parallel', short: 'Parallel', key: 'k', shift: false, shortcut: 'K', group: 'constraints', help: 'Make two lines parallel. Pick the first line, then the second.' },
  { kind: 'perpendicular', keywords: ['right angle', 'normal', 'square', 'perpendicular'], label: 'Perpendicular', short: 'Perpendicular', key: 'n', shift: false, shortcut: 'N', group: 'constraints', help: 'Make two lines perpendicular. Pick the first line, then the second.' },
  { kind: 'collinear', keywords: ['same line', 'align', 'collinear'], label: 'Collinear', short: 'Collinear', key: 'b', shift: false, shortcut: 'B', group: 'constraints', help: 'Put two lines on one line. Pick the first line, then the second.' },
  { kind: 'tangent', keywords: ['touch', 'smooth', 'tangent'], label: 'Tangent', short: 'Tangent', key: 'u', shift: false, shortcut: 'U', group: 'constraints', help: 'Make a line tangent to a circle or arc, or two circles or arcs tangent. Pick the first, then the second.' },
  { kind: 'equal', keywords: ['same size', 'match', 'equal'], label: 'Equal', short: 'Equal', key: 'q', shift: false, shortcut: 'Q', group: 'constraints', help: 'Make two lines equal in length, or two circles or arcs equal in radius. Pick the first, then the second.' },
  { kind: 'midpoint', keywords: ['middle', 'centre of', 'midpoint'], label: 'Midpoint', short: 'Midpoint', key: 'm', shift: false, shortcut: 'M', group: 'constraints', help: 'Put a point at the middle of a line. Pick a point, then a line.' },
  { kind: 'concentric', keywords: ['same centre', 'centre', 'concentric'], label: 'Concentric', short: 'Concentric', key: 'j', shift: false, shortcut: 'J', group: 'constraints', help: 'Give two circles or arcs the same centre. Pick the first, then the second.' },
  { kind: 'symmetric', keywords: ['mirror', 'reflect', 'symmetric'], label: 'Symmetric', short: 'Symmetric', key: 'w', shift: false, shortcut: 'W', group: 'constraints', help: 'Make two points symmetric about a line or a point. Pick the two points, then the axis line or centre point.' },
  { kind: 'fixed', keywords: ['lock', 'pin', 'anchor', 'ground', 'fix'], label: 'Fix', short: 'Fix', key: 'z', shift: false, shortcut: 'Z', group: 'constraints', help: 'Fix a point in place. Pick a point, or the end of a line.' },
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
  const hit = TOOL_CATALOG.find((t) => t.key !== undefined && t.key === k && t.shift === shiftKey);
  return hit ? hit.kind : null;
}

export function createTool(kind: ToolKind, ctx: ToolContext): SketchTool {
  switch (kind) {
    case 'point':
      return new PointTool(ctx);
    case 'trim':
      return new TrimTool(ctx);
    case 'copyEdges':
      return new CopyEdgesTool(ctx);
    case 'offset':
      return new OffsetTool(ctx);
    case 'mirror':
      return new MirrorTool(ctx);
    case 'patternLinear':
      return new PatternTool(ctx);
    case 'patternCircular':
      return new CircularPatternTool(ctx);
    case 'extend':
      return new ExtendTool(ctx);
    case 'fillet':
      return new CornerTool(ctx, 'fillet');
    case 'chamfer':
      return new CornerTool(ctx, 'chamfer');
    case 'line':
      return new LineTool(ctx, false);
    case 'polyline':
      return new LineTool(ctx, true);
    case 'spline':
      return new SplineTool(ctx);
    case 'text':
      return new TextTool(ctx);
    case 'rectangleCorner':
      return new CornerRectangleTool(ctx);
    case 'rectangleCentre':
      return new CentreRectangleTool(ctx);
    case 'rectangleRounded':
      return new RoundedRectangleTool(ctx);
    case 'circleCentre':
      return new CircleCentreTool(ctx);
    case 'circleThreePoint':
      return new CircleThreePointTool(ctx);
    case 'ellipse':
      return new EllipseTool(ctx);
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
    case 'coincident':
    case 'horizontal':
    case 'vertical':
    case 'parallel':
    case 'perpendicular':
    case 'tangent':
    case 'equal':
    case 'midpoint':
    case 'concentric':
    case 'symmetric':
    case 'pointOnCurve':
    case 'collinear':
    case 'fixed':
      return new ConstraintTool(kind, ctx);
  }
}

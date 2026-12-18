/**
 * Public kernel types. Provisional: contracts change when the parametric layer lands.
 * Nothing here refers to occt-wasm. Lengths are millimetres, angles are radians.
 * The operation-level contract (KernelOp, KernelResult, HistoryMapping) follows
 * docs/RESEARCH/PARAMETRIC_ARCHITECTURE.md section 6, with the differences listed in the package README.
 */

export type Vec3 = readonly [number, number, number];
export type Point2 = readonly [number, number];

/** A right-handed plane frame. `xDir` is projected onto the plane; `y = normal x xDir`. */
export interface PlaneFrame {
  origin: Vec3;
  xDir: Vec3;
  normal: Vec3;
}

/**
 * One piece of a profile loop. Each segment starts where the previous one ended.
 * `label` names the side face the segment sweeps into (for example "e3"). It becomes the
 * face's origin, which is how a lateral face is traced back to its sketch entity.
 */
export type ProfileSegment =
  | { kind: 'line'; to: Point2; label?: string }
  /** Circular arc through `via`, ending at `to`. Three distinct, non-collinear points. */
  | { kind: 'arc'; via: Point2; to: Point2; label?: string }
  /** Interpolating spline through the points in `through`, starting from the current point. Last point is the end. At least 2 points. */
  | { kind: 'spline'; through: readonly Point2[]; label?: string };

/** A closed chain of segments. The last segment must end at `start`. */
export interface PathLoop {
  kind: 'path';
  start: Point2;
  segments: readonly ProfileSegment[];
}

/** A full circle. Its side face is labelled `label`. */
export interface CircleLoop {
  kind: 'circle';
  center: Point2;
  radius: number;
  label?: string;
}

/**
 * A full ellipse (P8-07). `rotation` turns the major axis in the profile plane (radians, from the frame's xDir). Its side
 * face is labelled `label`. Only an extrusion takes it; a sweep or a loft refuses it.
 */
export interface EllipseLoop {
  kind: 'ellipse';
  center: Point2;
  majorRadius: number;
  minorRadius: number;
  rotation: number;
  label?: string;
}

export type ProfileLoop = PathLoop | CircleLoop | EllipseLoop;

/** A planar region: one outer loop, and any number of holes lying inside it. */
export interface PlanarProfile {
  frame: PlaneFrame;
  outer: ProfileLoop;
  holes?: readonly ProfileLoop[];
}

export type ExtrudeMode =
  | { kind: 'oneSide'; distance: number; direction?: Vec3 }
  | { kind: 'symmetric'; distance: number }
  | { kind: 'twoSided'; distanceA: number; distanceB: number };

export interface BoundingBox {
  min: Vec3;
  max: Vec3;
}

/** Exact geometry of a face, edge or vertex, read from the kernel (never from the display mesh). Read-only. */
export interface SurfaceData {
  /** plane, cylinder, cone, sphere, torus, or another kind the kernel names. */
  kind: string;
  radius?: number;
  /** The normal of a plane, or the axis of a cylinder, cone, sphere or torus. */
  axis?: Vec3;
  /** A point on that axis, or on the plane. */
  location?: Vec3;
}

export interface CurveData {
  /** line, circle, ellipse, or another kind. */
  kind: string;
  radius?: number;
  /** The direction of a line, or the normal of a circle or ellipse. */
  axis?: Vec3;
  /** A point on a line, or the centre of a circle or ellipse. */
  location?: Vec3;
}

export type SubMeasure =
  | { kind: 'face'; area: number; surface: SurfaceData; centre: Vec3; normal: Vec3 }
  | { kind: 'edge'; length: number; curve: CurveData; midpoint: Vec3 }
  | { kind: 'vertex'; point: Vec3 };

export type SubKind = 'face' | 'edge' | 'vertex';

export interface Properties {
  volume: number;
  area: number;
  bbox: BoundingBox;
  centerOfMass: Vec3;
  valid: boolean;
  faces: number;
  edges: number;
  vertices: number;
}


/** Triangle mesh and edge polylines with maps back to topology. All arrays are typed and transferable. */
export interface TessellationResult {
  /** XYZ per vertex. */
  positions: Float32Array;
  /** XYZ unit normal per vertex. */
  normals: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
  /** Face position for each triangle. Length = triangleCount. */
  triangleFace: Uint32Array;
  /** Per face position: [firstTriangle, triangleCount], in triangle units. Length = 2 * faceCount. */
  faceTriangles: Uint32Array;
  /** XYZ per edge polyline point. */
  edgePoints: Float32Array;
  /** Two point indices per segment, for drawing with line primitives. Length = 2 * segmentCount. */
  segmentIndices: Uint32Array;
  /** Edge position for each polyline segment. Length = segmentCount. */
  segmentEdge: Uint32Array;
  /** Per edge position: [firstPoint, pointCount], in point units. Count zero means no polyline. Length = 2 * edgeCount. */
  edgePointRanges: Uint32Array;
  /** XYZ of each vertex, in getSubShapes order. */
  vertexPositions: Float32Array;
  triangleCount: number;
  faceCount: number;
  edgeCount: number;
  vertexCount: number;
}

/** One segment of a 3D path. Each segment starts where the previous one ended (see KernelOp `path`). */
export type PathSegment3 =
  | { kind: 'line'; to: Vec3; label?: string }
  /** Circular arc through `via`, ending at `to`. Three distinct, non-collinear points. */
  | { kind: 'arc'; via: Vec3; to: Vec3; label?: string }
  /** Interpolating spline through `through`, starting from the current point. At least 2 points. */
  | { kind: 'spline'; through: readonly Vec3[]; label?: string };

/** Sweep orientation: `fixed` keeps the profile's first orientation (minimal twist), `follow` turns it with the path's
 * Frenet frame, `upright` keeps one direction (`up`, default +Z) fixed. */
export type SweepOrientation = 'fixed' | 'follow' | 'upright';
/** Corner transition at a path vertex: `mitre` cuts the corner square, `round` fills it with a round transition. */
export type CornerMode = 'mitre' | 'round';
/** Helix and thread hand: `right` winds counter-clockwise about its axis as it rises. */
export type Hand = 'right' | 'left';

/**
 * The operation-level GeometryKernel contract (docs/RESEARCH/PARAMETRIC_ARCHITECTURE.md section 6).
 * Operations are the unit of work. Tokens are valid only in the session that issued them and are
 * never persisted. History is positional, and unchanged sub-shapes are reported as `same`.
 */
import type { Vec3, PlanarProfile, ExtrudeMode, BoundingBox } from './types.js';

export type ShapeToken = string;
export type TopoType = 'face' | 'edge' | 'vertex';

/** Geometric fingerprint of a sub-shape, plain numbers, canonical mm. Computed by the kernel once per result. */
export interface Fingerprint {
  type: TopoType;
  /** Surface or curve class: 'plane', 'cylinder', 'sphere', 'line', 'circle', 'bspline', ... */
  geom: string;
  area?: number;
  length?: number;
  centroid: Vec3;
  /** Unit normal for planes, axis for cylinders, cones, spheres, circles and lines. */
  axis?: Vec3;
  radius?: number;
  /** A point on the axis of a cylinder, cone, sphere or torus, or the centre of a circle. Not set for planes or lines. */
  location?: Vec3;
}

/** A sub-shape of one input, by input number, kind and position in that input. */
export interface SubshapeAddr {
  input: number;
  kind: TopoType;
  index: number;
}

/** `solid` names the whole body when a sweep turns a face into the solid (a full revolve). A difference from section 6, listed in the README. */
export interface OutAddr {
  kind: TopoType | 'solid';
  index: number;
}

export type HistoryRelation = 'same' | 'modified' | 'generated' | 'deleted';

export interface HistoryMapping {
  relation: HistoryRelation;
  from: SubshapeAddr;
  /** Output sub-shapes. Empty for 'deleted'. A merge gives several `from` entries pointing at one `to`. */
  to: OutAddr[];
}

export interface OutSubshape {
  kind: TopoType;
  index: number;
  fingerprint: Fingerprint;
  /** Creation label set by the operation, e.g. 'cap:top' or 'lat:e3'. Only for sub-shapes the operation created. */
  origin?: string;
  /** For edges: indices of the two adjacent faces (-1 where there is none). */
  faces?: [number, number];
}

export interface KernelResult {
  shape: ShapeToken;
  faces: OutSubshape[];
  edges: OutSubshape[];
  history: HistoryMapping[];
  /** Bounds of the result in mm. Every result carries them, so through-all operations need no fixed distance (ADR-006). */
  bounds: BoundingBox;
  /** Number of solids in the result: two loose solids after a join mean the bodies shared no face. */
  solids: number;
  /** Volume of the result in mm^3. */
  volume: number;
  /** Imported files only: the parts the file holds (a STEP part, or one mesh object), each with its name and solid count. */
  parts?: readonly ImportedPart[];
  /**
   * Imported files only. False when the body is not a closed solid (an STL or 3MF mesh that does not sew, or a STEP sheet):
   * it is shown and can be measured by its box, and must never be cut or combined.
   */
  sewn?: boolean;
}

/** One part of an imported file. `colour` is sRGB in 0..1, present when the file gives one. */
export interface ImportedPart {
  readonly name: string;
  readonly colour?: readonly [number, number, number];
  readonly solids: number;
  readonly sewn: boolean;
}

/** Operations the kernel runs. `inputs` tokens are passed in the order the op names them. */
export type KernelOp =
  /** A rectangle in the XY plane, extruded by `depth` along +Z. `sideOrigins` labels the four sides, in order y=0, x=w, y=h, x=0. No inputs. */
  | { op: 'extrudeRect'; width: number; height: number; depth: number; sideOrigins: readonly [string, string, string, string] }
  /** A planar profile as a face. No inputs. */
  | { op: 'profileFace'; profile: PlanarProfile }
  /** Extrude a face token (input 0). */
  | { op: 'extrude'; mode: ExtrudeMode }
  /** Revolve a face token (input 0) about an axis. `angle` in radians, at most 2*PI. */
  | { op: 'revolve'; origin: Vec3; direction: Vec3; angle: number }
  | { op: 'box'; x: number; y: number; z: number }
  | { op: 'cylinder'; radius: number; height: number }
  | { op: 'sphere'; radius: number }
  /** Move input 0 by a vector. Returns a new body. */
  | { op: 'translate'; x: number; y: number; z: number }
  /** Boolean of inputs 0 and 1. */
  | { op: 'fuse' | 'cut' | 'intersect' }
  /** Fillet of edges of input 0. Every edge's input must be 0. */
  | { op: 'fillet'; radius: number; edges: SubshapeAddr[] }
  | { op: 'chamfer'; distance: number; edges: SubshapeAddr[] }
  /** Remove faces of input 0 and hollow it to `thickness`. */
  | { op: 'shell'; thickness: number; faces: SubshapeAddr[] }
  /** Merge same-domain faces of input 0 (whole body, OCCT unifySameDomain). */
  | { op: 'unify' }
  /** Transform input 0 by a 3x4 row-major affine matrix (12 numbers: rotation, mirror, translation or scale). Returns a new body. */
  | { op: 'transform'; matrix: readonly number[] };

export interface KernelCapabilities {
  readonly name: string;
  readonly history: boolean;
}

export interface GeometryKernel {
  readonly sessionId: string;
  readonly capabilities: KernelCapabilities;
  run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult>;
  /** Frees a token. Releasing a token that is not live is a no-op (ADR-006). */
  release(token: ShapeToken): Promise<void>;
  dispose(): Promise<void>;
}

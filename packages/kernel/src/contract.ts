/**
 * The operation-level GeometryKernel contract (docs/notes/RESEARCH/PARAMETRIC_ARCHITECTURE.md section 6).
 * Operations are the unit of work. Tokens are valid only in the session that issued them and are
 * never persisted. History is positional, and unchanged sub-shapes are reported as `same`.
 */
import type { Vec3, PlanarProfile, ExtrudeMode, BoundingBox, PathSegment3, SweepOrientation, CornerMode, Hand } from './types.js';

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
  /** STEP files only: how many loose surfaces beside the solids were left out. */
  leftOut?: number;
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
  /**
   * `unify` (fuse only, default true): a join merges the faces of one plane (OCCT unifySameDomain), with its history.
   * `unify: false` keeps the faces apart, as a join did before faces were merged; files saved then open with that.
   */
  | { op: 'fuse'; unify?: boolean }
  | { op: 'cut' | 'intersect' }
  /** Fillet of edges of input 0. Every edge's input must be 0. */
  | { op: 'fillet'; radius: number; edges: SubshapeAddr[] }
  | { op: 'chamfer'; distance: number; edges: SubshapeAddr[] }
  /** Remove faces of input 0 and hollow it to `thickness`. */
  | { op: 'shell'; thickness: number; faces: SubshapeAddr[] }
  /** Merge same-domain faces of input 0 (whole body, OCCT unifySameDomain). */
  | { op: 'unify' }
  /** Transform input 0 by a 3x4 row-major affine matrix (12 numbers: rotation, mirror, translation or scale). Returns a new body. */
  | { op: 'transform'; matrix: readonly number[] }
  /**
   * Moves the faces of input 0 (a solid; `faces` are positions in its face list, all on input 0) along their normals by
   * `distance` mm: positive moves them out of the material, negative in. Returns a solid with history (P8-02, thicken).
   */
  | { op: 'offsetFaces'; faces: SubshapeAddr[]; distance: number }
  /**
   * Thickens input 0, a face or an open shell (a sheet), into a solid. `thickness` mm, positive along the sheet's normal
   * (for a chainSheet: toward T x depth, see sheet.ts). Returns a solid with history (P8-02, thicken of a sheet body).
   */
  | { op: 'thickenSheet'; thickness: number }
  /**
   * Tilts the faces of input 0 (a solid; `faces` as offsetFaces) by `angle` radians, above 0 and below pi/2, about `direction`,
   * each face held where it meets the neutral plane (origin and normal). Returns a solid with history (P8-02, draft).
   */
  | { op: 'draft'; faces: SubshapeAddr[]; angle: number; direction: Vec3; neutral: { origin: Vec3; normal: Vec3 } }
  /**
   * A sheet along a chain of segments from `start`, copied by `depth` (a vector): one lateral face per segment, labelled
   * `lat:<label>`, and no caps. An open chain, or a closed one that ends on its start (a tube of faces). No inputs. Returns a
   * shell with no volume (P8-02, rib and surface). The chain must not meet itself or fold back.
   */
  | { op: 'chainSheet'; start: Vec3; segments: readonly PathSegment3[]; depth: Vec3; closed?: boolean }
  /**
   * A chain of connected 3D segments from `start`. No inputs. Returns a wire token (no faces, no volume). Each edge is
   * labelled `path:<label>` in the result's edge origins. The chain must not meet itself, fold back, or close on its start.
   */
  | { op: 'path'; start: Vec3; segments: readonly PathSegment3[] }
  /** One ordered path wire from chosen edges of the body (input 0): the edges are body edge indices (P7-06). */
  | { op: 'edgePath'; edges: readonly number[] }
  /**
   * Sweep one or more profile faces (inputs 0..n-2, each from `profileFace`; holes are allowed) along a path (input n-1,
   * from `path`). The profile must lie in a plane through the path's start point. Returns one body, or a compound when
   * several profiles are swept side by side. `orientation`: fixed (minimal twist), follow (Frenet frame) or upright (`up`,
   * default +Z, held fixed; the path must not run along it). `corner`: mitre (a sharp corner) or round (a round transition).
   * The parallel mode is not offered: it is wrong on bends. `twist` (radians, right-handed about the path direction)
   * needs `orientation: 'fixed'` and a single straight path. Faces are named `lat:<profile label>/<path label>`,
   * `cap:start`, `cap:end`, or `corner:<a>+<b>:<plane|band>` for a round transition.
   */
  | { op: 'sweep'; orientation: SweepOrientation; corner: CornerMode; up?: Vec3; twist?: number }
  /**
   * A solid through two or more profile faces (inputs, in order; each from `profileFace`, without holes). `ruled` joins
   * neighbouring sections by straight surfaces, otherwise by smooth ones. `startPoint` or `endPoint` ends the loft at a
   * point (an apex) instead of its first or last section. There are no tangent conditions at the ends: the engine
   * has no way to set them, so a loft leaves its ends at the sections, normal to them. Faces are named
   * `lat:<section label>@<span>` (span `0-1` between sections 0 and 1, `apex-0` or `n-apex` for an apex), `cap:start`,
   * `cap:end`. A face whose span cannot be proved is left unnamed.
   */
  | { op: 'loft'; ruled: boolean; startPoint?: Vec3; endPoint?: Vec3 }
  /**
   * A helix about `axis` through `origin`: `turns` turns of `pitch` each (height turns * pitch), radius `radius`, turning
   * counter-clockwise about the axis as it rises for `right`, clockwise for `left`. With `endRadius` the radius changes
   * evenly from `radius` to `endRadius` (a conical helix, a spline through sampled points). No inputs. Returns a wire
   * token with one edge labelled `helix:helix`. Its start point is the curve's first point (read from the wire).
   */
  | { op: 'helix'; origin: Vec3; axis: Vec3; pitch: number; turns: number; radius: number; endRadius?: number; hand: Hand }
  /**
   * The groove of an ISO metric thread, to cut away from a body with `cut` (inputs: the body, then this groove). Diameter
   * `diameter` is the nominal size (the major diameter). The clearance `clearance` is diametral (ISO 965 style): the whole
   * profile moves radially by clearance / 2, on that part only, and the flank slope and the flat widths do not change.
   * External: the bolt's major, pitch and root radii are each smaller by clearance / 2, so the groove is cut from a rod of
   * the nominal diameter and the rod is turned down by clearance / 2 along the thread (the groove then carries a ring
   * from the moved crest to the rod's surface). Internal: the nut's minor, pitch and major radii are each larger by
   * clearance / 2: the groove is cut from a body with a bore of the minor diameter plus the clearance (d - 1.08253 P +
   * clearance), and widens it to the major plus the clearance. A bolt and a nut with the same clearance, and their
   * grooves half a pitch apart along the axis, leave a flank gap of clearance times sin 30 along the flank normal (0.1 mm at 0.2). The groove runs
   * `length` along `axis` from `origin`, with flat ends. Pitch at most a quarter of the diameter, length at least one
   * pitch. Its faces are named `thread:cover:<n>`, `thread:flank-lower:<n>`, `thread:root:<n>`, `thread:flank-upper:<n>`
   * (n counts the patches of under a turn, in the library's order), and `thread:end:origin`, `thread:end:length`. With a
   * clearance on an external thread the groove's cover, root and crest faces are named `thread:cover:<n>`, `thread:root:<n>`
   * and `thread:crest:<n>`, with the ends; its flanks carry no name. The external profile (ISO 68-1) has its flanks at 30 degrees,
   * crest flat P/8 at the major, depth 0.61343 P, so the root flat at the minor is P/6; the internal profile is 30 degrees too. A left hand is the mirror image of a right-hand groove, and carries the same names.
   * No inputs. Returns a solid.
   */
  | { op: 'thread'; kind: 'external' | 'internal'; diameter: number; pitch: number; length: number; hand: Hand; clearance?: number; origin?: Vec3; axis?: Vec3 };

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

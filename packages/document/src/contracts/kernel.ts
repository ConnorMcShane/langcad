import type { RawMeasure as MeasuredGeometry } from '../measure/measure';
// GeometryKernel: the contract between the document layer and any B-rep binding (occt-wasm
// in packages/kernel, or a fake in tests). It is owned by this package. A binding is
// structurally compatible with it and does not import this package. Revision: ADR-006 (2026-12-15).
//
// Rules for every binding:
//   1. Operations are small single steps. The document layer composes them: one profile region
//      per sweep, several sweeps joined with fuse, booleans binary, and face and edge keys carried
//      through each step by the document layer's history.
//   2. Shape tokens are valid only in the session that issued them. They are never persisted. A new
//      session makes every earlier token stale. Releasing an unknown token is a no-op.
//   3. History is positional: indices into the input and output sub-shape lists, in the order
//      the binding reports them. Unchanged sub-shapes are reported with relation 'same'. One input
//      sub-shape may appear in several mappings (for example 'same' and 'generated').
//   4. Creation labels (`origin`) on new faces come from the operation adapter, carried in the
//      profile geometry, never from the kernel's index order.
//   5. Every KernelResult carries the bounds of the result, so the document layer can size
//      through-all operations. Nothing uses a fixed large distance.
//   6. Errors are recognised by name and code, never by class: an error is a KernelError when its
//      `name` is 'KernelError' and its `code` is one of KERNEL_ERROR_CODES. See `isKernelFailure`.
//   7. Shell is inward only. Outward shell is not offered and the document layer reports it as
//      unsupported.

export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];

/**
 * A plane in model coordinates (Z-up, right-handed, mm). The y direction is always
 * normal x xDir, so a frame is fully described by origin, xDir and normal.
 */
export interface PlaneFrame {
  readonly origin: V3;
  readonly xDir: V3;
  readonly normal: V3;
}

export interface Bounds {
  readonly min: V3;
  readonly max: V3;
}

export type ShapeToken = string;

export type KernelTopoType = 'face' | 'edge' | 'vertex';

export interface SubshapeAddr {
  /** Index of the input shape in the operation's input list. */
  readonly input: number;
  readonly kind: KernelTopoType;
  readonly index: number;
}

/**
 * An output sub-shape. `kind: 'solid'` is the result solid itself, which is how a revolve
 * reports that a profile face became a solid. Its index is always 0.
 */
export interface OutAddr {
  readonly kind: KernelTopoType | 'solid';
  readonly index: number;
}

export type HistoryRelation = 'same' | 'modified' | 'generated' | 'deleted';

/**
 * One input sub-shape and what became of it. Relations can fan out and in:
 * - a split: one input face maps to several output faces (`to` has several entries);
 * - a merge: several input faces point at one output face (the same `to` in several mappings);
 * - an input may have several mappings at once, for example 'same' and 'generated'.
 * Empty `to` is only valid for 'deleted'.
 */
export interface HistoryMapping {
  readonly relation: HistoryRelation;
  readonly from: SubshapeAddr;
  readonly to: readonly OutAddr[];
}

/**
 * Plane-local curve of one profile edge. `label` is the creation label of the face it sweeps.
 * Curves of one region are in loop order.
 */
export type ProfileCurve =
  | { readonly kind: 'line'; readonly label: string; readonly start: V2; readonly end: V2 }
  /** Sweep is signed: positive counter-clockwise, in radians. */
  | { readonly kind: 'arc'; readonly label: string; readonly center: V2; readonly radius: number; readonly startAngle: number; readonly sweep: number }
  | { readonly kind: 'circle'; readonly label: string; readonly center: V2; readonly radius: number }
  | { readonly kind: 'spline'; readonly label: string; readonly points: readonly V2[] }
  /** P8-07. A whole ellipse about `center`: radii in mm, rotation (radians) of the major axis from the frame's x direction. */
  | { readonly kind: 'ellipse'; readonly label: string; readonly center: V2; readonly majorRadius: number; readonly minorRadius: number; readonly rotation: number };

/** A closed region in plane-local coordinates: one outer loop and any holes. */
export interface ProfileRegion {
  readonly outer: readonly ProfileCurve[];
  readonly holes: readonly (readonly ProfileCurve[])[];
}

export interface OutSubshape {
  readonly kind: KernelTopoType;
  readonly index: number;
  readonly fingerprint: {
    readonly type: KernelTopoType;
    readonly geom: string;
    readonly area?: number;
    readonly length?: number;
    readonly centroid: V3;
    readonly axis?: V3;
    readonly radius?: number;
    /** A point on the axis of a cylinder, cone, sphere or torus, or the centre of a circle (kernel 5.27 fingerprints). */
    readonly location?: V3;
  };
  /** Creation label set by the operation adapter, for newly created sub-shapes. */
  readonly origin?: string;
  /** Edges only: indices of the two adjacent faces in the output. */
  readonly faces?: readonly [number, number];
}

export interface KernelResult {
  readonly shape: ShapeToken;
  readonly faces: readonly OutSubshape[];
  readonly edges: readonly OutSubshape[];
  readonly history: readonly HistoryMapping[];
  readonly bounds: Bounds;
  /** Solids in the result and its volume (mm^3). The real kernel reports both; the fake does not, and a combine then judges contact from the history. */
  readonly solids?: number;
  readonly volume?: number;
  /** Imported files only: the parts of the file, in file order. */
  readonly parts?: readonly ImportedPart[];
  /** Imported files only. False when the body is not a closed solid: it is shown and measured by its box, and never cut or combined. */
  readonly sewn?: boolean;
}

export type BooleanKind = 'fuse' | 'cut' | 'intersect';

/**
 * One piece of a sweep path, in model coordinates (mm). A line to `to`; an arc through `via` ending at `to`; or a spline
 * through `through`, starting from the current point. Labels name the faces the piece sweeps.
 */
export type SweepSegmentSpec =
  | { readonly kind: 'line'; readonly to: V3; readonly label?: string }
  | { readonly kind: 'arc'; readonly via: V3; readonly to: V3; readonly label?: string }
  | { readonly kind: 'spline'; readonly through: readonly V3[]; readonly label?: string };

/**
 * A sweep path: a chain of pieces from `start`, or a helix (its radius, pitch, turns and hand, about an axis through
 * `origin`; `endRadius` makes it conical). The profile must lie on the path's start.
 *
 * `edges` (P7-06) is a path of edges of the body, which is the sweep's input 0: each address names an edge of that body
 * (`input` is 0). The kernel orders them into one chain by their end points; the profile must lie on an end of an open
 * chain, or on a vertex of a closed loop.
 */
export type SweepPathSpec =
  | { readonly kind: 'chain'; readonly start: V3; readonly segments: readonly SweepSegmentSpec[] }
  | { readonly kind: 'helix'; readonly origin: V3; readonly axis: V3; readonly pitch: number; readonly turns: number; readonly radius: number; readonly endRadius?: number; readonly hand: 'right' | 'left' }
  | { readonly kind: 'edges'; readonly edges: readonly SubshapeAddr[] };

export type KernelOp =
  /** Sweeps one region along the frame normal from `from` to `to` (mm, signed along the normal). */
  | { readonly op: 'extrude'; readonly frame: PlaneFrame; readonly region: ProfileRegion; readonly from: number; readonly to: number }
  /** Revolves one region about an axis (model coordinates) by `angle` radians. */
  | { readonly op: 'revolve'; readonly frame: PlaneFrame; readonly region: ProfileRegion; readonly axisOrigin: V3; readonly axisDir: V3; readonly angle: number }
  /** Combines inputs[0] with inputs[1]. Binary: chain several for more bodies. */
  /** `unify` (fuse only): a join merges the faces of one plane. Absent or true: merged. False: kept apart, as before (tests use it to make older files). */
  | { readonly op: 'boolean'; readonly kind: BooleanKind; readonly unify?: boolean }
  | { readonly op: 'fillet'; readonly radius: number; readonly edges: readonly SubshapeAddr[] }
  | { readonly op: 'chamfer'; readonly distance: number; readonly edges: readonly SubshapeAddr[] }
  /** Removes `openFaces` and offsets the rest inward by `thickness`. */
  | { readonly op: 'shell'; readonly thickness: number; readonly openFaces: readonly SubshapeAddr[] }
  /** Merges coplanar and co-cylindrical faces of the whole body. */
  | { readonly op: 'unify' }
  /** Moves inputs[0] by a 3x4 row-major affine matrix (12 numbers): rotation, mirror, translation. Keeps history. */
  | { readonly op: 'transform'; readonly matrix: readonly number[] }
  /**
   * Sweeps one region (an outer loop and any holes, on `frame`) along `path`. The profile lies on the path's start. The
   * orientation and corner are as the kernel's sweep: `follow`, `upright` or `fixed` (`twist` needs `fixed`, and a
   * straight path), and `mitre` or `round` corners. Sweeps of one region make one solid. An edge path
   * has the body as its only input (inputs[0]); the other paths have none.
   */
  | { readonly op: 'sweep'; readonly frame: PlaneFrame; readonly region: ProfileRegion; readonly path: SweepPathSpec; readonly orientation: 'follow' | 'upright' | 'fixed'; readonly corner: 'mitre' | 'round'; readonly twist?: number }
  /**
   * A solid through two or more sections, in order. Each section is one outer loop (no holes) on its own frame. `ruled`
   * joins neighbouring sections by straight faces. `apex` ends the solid at a point (model coordinates) past the last section.
   */
  | { readonly op: 'loft'; readonly sections: readonly { readonly frame: PlaneFrame; readonly region: ProfileRegion }[]; readonly ruled: boolean; readonly apex?: V3 }
  /**
   * Reads an imported file into one body (P7-04). No inputs. STEP is read in millimetres with its parts' names and colours.
   * STL and 3MF are sewn into solids; a mesh that does not close is returned with `sewn: false`. `units` is the unit an STL
   * is in; a 3MF must declare the same unit, and a STEP file is always read in millimetres.
   */
  | { readonly op: 'import'; readonly format: KernelImportFormat; readonly units: KernelImportUnits; readonly bytes: Uint8Array }
  /**
   * The groove of an ISO metric thread (P7-03), a solid with no inputs, cut away from a body with `boolean` 'cut'. `diameter`
   * is the nominal (major) diameter; `origin` and `axis` place the groove, which runs `length` along the axis. Pitch and length
   * are in mm. `clearance` is the diametral allowance (mm). Left hand is the mirror of right hand.
   */
  | {
      readonly op: 'thread';
      readonly kind: 'external' | 'internal';
      readonly diameter: number;
      readonly pitch: number;
      readonly length: number;
      readonly hand: 'right' | 'left';
      readonly clearance: number;
      readonly origin: V3;
      readonly axis: V3;
    }
  /**
   * Thicken of a solid's faces (P8-02). Moves `faces` of input 0 along their normals by `distance` (mm): positive moves them out
   * of the material. Each face is a position in the body's face list, with input 0.
   */
  | { readonly op: 'offsetFaces'; readonly faces: readonly SubshapeAddr[]; readonly distance: number }
  /**
   * Thicken of a sheet body (P8-02). Makes input 0 (a sheet) a solid `thickness` mm thick, positive along the sheet's normal.
   */
  | { readonly op: 'thickenSheet'; readonly thickness: number }
  /**
   * Draft (P8-02). Tilts the `faces` of input 0 by `angle` radians (above 0, below pi/2) about `direction`, each face held where
   * it meets the neutral plane (origin and normal).
   */
  | { readonly op: 'draft'; readonly faces: readonly SubshapeAddr[]; readonly angle: number; readonly direction: V3; readonly neutral: { readonly origin: V3; readonly normal: V3 } }
  /**
   * A sheet along a chain of segments from `start`, copied by `depth` (a vector): one face per segment named `lat:<label>`, no caps.
   * `closed` makes a chain that ends on its start (a tube of faces). No inputs. Used by rib and surface (P8-02).
   */
  | { readonly op: 'chainSheet'; readonly start: V3; readonly segments: readonly SweepSegmentSpec[]; readonly depth: V3; readonly closed?: boolean };

export type KernelImportFormat = 'step' | 'stl' | '3mf';
export type KernelImportUnits = 'mm' | 'cm' | 'm' | 'in';

/** One part of an imported file: its name, colour (sRGB 0..1, when the file gives one), solid count and whether it is a closed solid. */
export interface ImportedPart {
  readonly name: string;
  readonly colour?: readonly [number, number, number];
  readonly solids: number;
  readonly sewn: boolean;
}

/** Returns the bytes of an imported file by its SHA-256, or undefined when the store has no such file. Injected by the app. */
export type BlobSource = (sha256: string) => Promise<Uint8Array | undefined>

export interface KernelCapabilities {
  readonly name: string;
  /** false means the regenerator resolves references by fingerprint only and the UI must say so. */
  readonly history: boolean;
}

export interface TessellationQuality {
  /** Maximum chordal deviation, mm. */
  readonly linear: number;
  /** Maximum angular deviation, radians. */
  readonly angular: number;
}

/**
 * Display geometry by position. The document layer keys each position (see display/keys.ts). Entries are in
 * position order: `faces[i]` is face position i, `edges[i]` is edge position i, `vertices[i]` is vertex i.
 * Each face has its own vertices (not shared with another face), with unit normals per vertex.
 */
export interface TessellatedBody {
  readonly faces: readonly { readonly index: number; readonly positions: Float32Array; readonly normals: Float32Array; readonly indices: Uint32Array }[];
  readonly edges: readonly { readonly index: number; readonly points: Float32Array }[];
  readonly vertices: readonly { readonly index: number; readonly position: V3 }[];
}

export interface GeometryKernel {
  readonly sessionId: string;
  readonly capabilities: KernelCapabilities;
  run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult>;
  /** Frees a token. Releasing an unknown token is a harmless no-op. */
  release(token: ShapeToken): Promise<void>;
  tessellate(token: ShapeToken, quality: TessellationQuality): Promise<TessellatedBody>;
  /**
   * The exact geometry of one face, edge or vertex of a body, by its index in the body (read-only). Optional: a kernel
   * without it leaves the Measure tool off.
   */
  measure?(token: ShapeToken, kind: 'face' | 'edge' | 'vertex', index: number, options?: { readonly signal?: AbortSignal }): Promise<MeasuredGeometry>;
  /** Exact shortest distance between one sub-shape of a body and one of another (or the same) body. Read-only. */
  distance?(a: ShapeToken, kindA: 'face' | 'edge' | 'vertex', indexA: number, b: ShapeToken, kindB: 'face' | 'edge' | 'vertex', indexB: number, options?: { readonly signal?: AbortSignal }): Promise<number>;
  dispose(): Promise<void>;
}

export const KERNEL_ERROR_CODES = ['FAILED_OPERATION', 'INVALID_INPUT', 'CANCELLED', 'WORKER_CRASHED', 'UNKNOWN_TOKEN'] as const;
export type KernelErrorCode = (typeof KERNEL_ERROR_CODES)[number];

/** A kernel failure as seen by the document layer. Any binding's error with this shape qualifies. */
export interface KernelFailure extends Error {
  readonly name: 'KernelError';
  readonly code: KernelErrorCode;
  readonly reason?: string;
}

/**
 * True when `err` is a kernel failure. Recognised by name and code, never by class: the kernel
 * package and this package do not share classes.
 */
export function isKernelFailure(err: unknown): err is KernelFailure {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { name?: unknown; code?: unknown };
  return e.name === 'KernelError' && typeof e.code === 'string' && (KERNEL_ERROR_CODES as readonly string[]).includes(e.code);
}

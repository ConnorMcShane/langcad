// GeometryKernel: the contract between the document layer and any B-rep binding (occt-wasm
// in packages/kernel, or a fake in tests). It is owned by this package. A binding is
// structurally compatible with it and does not import this package.
//
// Rules for every binding:
//   1. Operations are the unit of work. The document layer builds a KernelOp from a feature and
//      never calls a binding's booleans or fillets directly.
//   2. Shape tokens are valid only in the session that issued them. They are never persisted.
//   3. History is positional: indices into the input and output sub-shape lists, in the order
//      the binding reports them. Unchanged sub-shapes are reported with relation 'same'.
//   4. Creation labels (`origin`) on new faces come from the operation adapter, carried in the
//      profile geometry, never from the kernel's index order.
//   5. Cancellation is checked before an operation starts. A running operation is not interrupted.
//   6. Errors are KernelError: FAILED_OPERATION for an impossible geometric request, INVALID_INPUT
//      for a bad request or token, CANCELLED when the signal fired first.

export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];

/** A plane in model coordinates (Z-up, right-handed, mm). Local x and y span the plane. */
export interface PlaneFrame {
  readonly origin: V3;
  readonly xDir: V3;
  readonly yDir: V3;
  readonly normal: V3;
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
 * An output sub-shape. `kind: 'solid'` is the result solid itself, which is how a full revolve
 * reports that a profile face became a solid. Its index is always 0.
 */
export interface OutAddr {
  readonly kind: KernelTopoType | 'solid';
  readonly index: number;
}

/**
 * Extrude and revolve take no input shapes. Their history may still name the profile faces as
 * input 0 (an implicit input). The document layer ignores history that names a missing input.
 */
export type HistoryRelation = 'same' | 'modified' | 'generated' | 'deleted';

/**
 * One input sub-shape and what became of it. Relations can fan out and in:
 * - a split: one input face maps to several output faces (`to` has several entries);
 * - a merge: several input faces point at one output face (the same `to` in several mappings);
 * - a revolve: a profile face maps to `{ kind: 'solid', index: 0 }`.
 * Empty `to` is only valid for 'deleted'.
 */
export interface HistoryMapping {
  readonly relation: HistoryRelation;
  readonly from: SubshapeAddr;
  readonly to: readonly OutAddr[];
}

/** Plane-local curve of one profile edge. `label` is the creation label of the face it sweeps. */
export type ProfileCurve =
  | { readonly kind: 'line'; readonly label: string; readonly start: V2; readonly end: V2 }
  /** Sweep is signed: positive counter-clockwise, in radians. */
  | { readonly kind: 'arc'; readonly label: string; readonly center: V2; readonly radius: number; readonly startAngle: number; readonly sweep: number }
  | { readonly kind: 'circle'; readonly label: string; readonly center: V2; readonly radius: number }
  | { readonly kind: 'spline'; readonly label: string; readonly points: readonly V2[] };

/** A closed region in plane-local coordinates. Curves are in loop order. */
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
}

export type BooleanKind = 'fuse' | 'cut' | 'common';

export type KernelOp =
  /** Extrudes regions along the frame normal from `from` to `to` (mm). `to: null` means unbounded. */
  | { readonly op: 'extrude'; readonly frame: PlaneFrame; readonly regions: readonly ProfileRegion[]; readonly from: number; readonly to: number | null }
  /** Revolves regions about an axis (model coordinates) by `angle` radians. */
  | { readonly op: 'revolve'; readonly frame: PlaneFrame; readonly regions: readonly ProfileRegion[]; readonly axisOrigin: V3; readonly axisDir: V3; readonly angle: number }
  /** Combines inputs[0] with every later input. */
  | { readonly op: 'boolean'; readonly kind: BooleanKind }
  | { readonly op: 'fillet'; readonly radius: number; readonly edges: readonly SubshapeAddr[] }
  | { readonly op: 'chamfer'; readonly distance: number; readonly edges: readonly SubshapeAddr[] }
  /** Removes `openFaces` and offsets the rest by `thickness`. `inward` offsets into the solid. */
  | { readonly op: 'shell'; readonly thickness: number; readonly inward: boolean; readonly openFaces: readonly SubshapeAddr[] }
  /** Maintenance and test operations: a face split in two, and a merge of two faces. */
  | { readonly op: 'splitFace'; readonly face: number }
  | { readonly op: 'unifyFaces'; readonly a: number; readonly b: number };

export interface KernelCapabilities {
  readonly name: string;
  /** false means the regenerator resolves references by fingerprint only and the UI must say so. */
  readonly history: boolean;
}

export interface GeometryKernel {
  readonly sessionId: string;
  readonly capabilities: KernelCapabilities;
  run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult>;
  /** Frees a token. Releasing an unknown token is an error-free no-op. */
  release(token: ShapeToken): Promise<void>;
  dispose(): Promise<void>;
}

export type KernelErrorCode = 'FAILED_OPERATION' | 'INVALID_INPUT' | 'CANCELLED';

export class KernelError extends Error {
  readonly code: KernelErrorCode;
  constructor(code: KernelErrorCode, message: string) {
    super(message);
    this.name = 'KernelError';
    this.code = code;
  }
}

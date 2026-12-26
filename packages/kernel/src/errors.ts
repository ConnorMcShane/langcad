/**
 * Typed kernel errors, shaped to the GeometryKernel contract (docs/notes/RESEARCH/PARAMETRIC_ARCHITECTURE.md
 * section 6). `code` is the contract set. `reason` says which failure it was (for example
 * SELF_INTERSECTING_PROFILE). Every error names the feature and gives a likely cause.
 * Nothing here refers to occt-wasm: the adapter maps library errors onto these.
 */

/** The contract's codes. */
export const KERNEL_ERROR_CODES = [
  /** Bad values or geometry from the caller: NaN, zero or negative sizes, open or crossing profiles. */
  'INVALID_INPUT',
  /** The kernel could not do the operation on valid input: a fillet too large, a failed boolean. */
  'FAILED_OPERATION',
  /** The request was cancelled while it was still queued, or before it started. */
  'CANCELLED',
  /** The worker died. In-flight requests fail with this. */
  'WORKER_CRASHED',
  /** The token was never issued by this session, was released, or came from before a crash. */
  'UNKNOWN_TOKEN',
] as const;

export type KernelErrorCode = (typeof KERNEL_ERROR_CODES)[number];

/** Finer-grained failure names. Each maps to exactly one code. */
export const KERNEL_REASONS = [
  'INVALID_INPUT',
  /** A size or a coordinate above MAX_LENGTH. */
  'TOO_LARGE',
  'DEGENERATE_GEOMETRY',
  'SELF_INTERSECTING_PROFILE',
  'INVALID_PROFILE',
  'CONSTRUCTION_FAILED',
  'FILLET_FAILED',
  'EDGE_IS_SEAM',
  'EDGE_IS_SMOOTH',
  /** An edge meets the next one at a slight bend, and only one of the two is picked: the blend has no place to end. */
  'EDGE_RUNS_ON',
  'CHAMFER_FAILED',
  'SHELL_FAILED',
  'BOOLEAN_FAILED',
  'INVALID_RESULT',
  'TESSELLATION_FAILED',
  'IMPORT_FAILED',
  'IMPORT_TOO_LARGE',
  'EXPORT_FAILED',
  'UNSUPPORTED_OPERATION',
  /** A path whose edges meet another edge of itself, fold back, or close on its start. */
  'SELF_INTERSECTING_PATH',
  /** A bend of the path has a smaller radius than the profile is wide: the inner side would fold through itself. */
  'BEND_TOO_TIGHT',
  /** Picked edges that do not form one chain: three meet at a point, or they fall into separate runs (P7-06). */
  'EDGES_NOT_CHAIN',
  /** A profile that does not lie on an end of an open path, or on a vertex of a closed loop (P7-06). */
  'PROFILE_OFF_PATH',
  /** Two profiles swept along one path would share volume. */
  'OVERLAPPING_PROFILES',
  'SWEEP_FAILED',
  'LOFT_FAILED',
  'THREAD_FAILED',
  /** A thicken or moved face the kernel cannot build: the distance runs past a neighbouring face, or leaves no wall. */
  'THICKEN_FAILED',
  /** A draft the kernel cannot build: a face parallel to the pull, a neutral plane that misses the faces, or an angle it cannot take. */
  'DRAFT_FAILED',
  /** A chain of sketch curves that cannot be made into a sheet: a segment with no length, or a depth of zero. */
  'SHEET_FAILED',
  'CANCELLED',
  'WORKER_CRASHED',
  'UNKNOWN_TOKEN',
  'KERNEL_INTERNAL',
] as const;

export type KernelReason = (typeof KERNEL_REASONS)[number];

const CODE_OF_REASON: Readonly<Record<KernelReason, KernelErrorCode>> = {
  INVALID_INPUT: 'INVALID_INPUT',
  TOO_LARGE: 'INVALID_INPUT',
  DEGENERATE_GEOMETRY: 'INVALID_INPUT',
  SELF_INTERSECTING_PROFILE: 'INVALID_INPUT',
  INVALID_PROFILE: 'INVALID_INPUT',
  UNSUPPORTED_OPERATION: 'INVALID_INPUT',
  SELF_INTERSECTING_PATH: 'INVALID_INPUT',
  BEND_TOO_TIGHT: 'INVALID_INPUT',
  EDGES_NOT_CHAIN: 'INVALID_INPUT',
  PROFILE_OFF_PATH: 'INVALID_INPUT',
  OVERLAPPING_PROFILES: 'INVALID_INPUT',
  SWEEP_FAILED: 'FAILED_OPERATION',
  LOFT_FAILED: 'FAILED_OPERATION',
  THREAD_FAILED: 'FAILED_OPERATION',
  THICKEN_FAILED: 'FAILED_OPERATION',
  DRAFT_FAILED: 'FAILED_OPERATION',
  SHEET_FAILED: 'FAILED_OPERATION',
  CONSTRUCTION_FAILED: 'FAILED_OPERATION',
  FILLET_FAILED: 'FAILED_OPERATION',
  EDGE_IS_SEAM: 'FAILED_OPERATION',
  EDGE_IS_SMOOTH: 'FAILED_OPERATION',
  EDGE_RUNS_ON: 'FAILED_OPERATION',
  CHAMFER_FAILED: 'FAILED_OPERATION',
  SHELL_FAILED: 'FAILED_OPERATION',
  BOOLEAN_FAILED: 'FAILED_OPERATION',
  INVALID_RESULT: 'FAILED_OPERATION',
  TESSELLATION_FAILED: 'FAILED_OPERATION',
  IMPORT_FAILED: 'FAILED_OPERATION',
  IMPORT_TOO_LARGE: 'INVALID_INPUT',
  EXPORT_FAILED: 'FAILED_OPERATION',
  CANCELLED: 'CANCELLED',
  WORKER_CRASHED: 'WORKER_CRASHED',
  UNKNOWN_TOKEN: 'UNKNOWN_TOKEN',
  KERNEL_INTERNAL: 'FAILED_OPERATION',
};

export interface KernelErrorInit {
  reason: KernelReason;
  feature: string;
  message: string;
  likelyCause?: string;
  /** Zero-based positions of the edges the kernel reported as failing, when it named any. */
  faultyEdges?: readonly number[];
}

/** Plain form of a KernelError, safe to post between threads. */
export interface SerializedKernelError {
  code: KernelErrorCode;
  reason: KernelReason;
  feature: string;
  message: string;
  likelyCause: string;
  faultyEdges?: number[];
}

export class KernelError extends Error {
  readonly code: KernelErrorCode;
  readonly reason: KernelReason;
  readonly feature: string;
  readonly likelyCause: string;
  readonly faultyEdges: readonly number[] | undefined;

  constructor(init: KernelErrorInit) {
    super(`${init.feature}: ${init.message}`);
    this.name = 'KernelError';
    this.code = CODE_OF_REASON[init.reason];
    this.reason = init.reason;
    this.feature = init.feature;
    this.likelyCause = init.likelyCause ?? likelyCauseFor(init.feature);
    this.faultyEdges = init.faultyEdges;
  }

  serialize(): SerializedKernelError {
    const out: SerializedKernelError = {
      code: this.code,
      reason: this.reason,
      feature: this.feature,
      message: this.message.slice(this.feature.length + 2),
      likelyCause: this.likelyCause,
    };
    if (this.faultyEdges) out.faultyEdges = [...this.faultyEdges];
    return out;
  }

  static from(error: SerializedKernelError): KernelError {
    return new KernelError({
      reason: error.reason,
      feature: error.feature,
      message: error.message,
      likelyCause: error.likelyCause,
      ...(error.faultyEdges ? { faultyEdges: error.faultyEdges } : {}),
    });
  }
}

/** A WebAssembly trap (unreachable, out-of-bounds memory, abort): the module state can no longer be trusted. */
export function isWasmTrap(e: unknown): boolean {
  return typeof WebAssembly !== 'undefined' && e instanceof WebAssembly.RuntimeError;
}

export function isKernelError(e: unknown): e is KernelError {
  return e instanceof KernelError;
}

/** Likely causes by feature. Shown next to the feature name and the code. */
export const LIKELY_CAUSE: Readonly<Record<string, string>> = {
  primitive: 'A dimension is too small for the kernel tolerance, or the parameters describe a degenerate solid.',
  profile: 'The loop is not closed, or the frame is not a usable plane.',
  extrude: 'The profile is not a closed planar face, or the extrusion vector is degenerate.',
  revolve: 'The profile touches or crosses the axis, or the angle is too small to build a sweep.',
  boolean:
    'The operands touch tangentially, share coincident faces, or are nearly coincident. Move one operand slightly, or use a different operation.',
  fillet:
    'The radius is larger than the adjacent faces allow, so the blend runs past a face it needs. Reduce the radius, or fillet fewer edges.',
  chamfer:
    'The setback is larger than an adjacent face allows, or chamfers on neighbouring edges cannot meet at their shared vertex. Reduce the distance.',
  shell:
    'The wall thickness is larger than the solid allows, or the removed faces leave no closed wall. Reduce the thickness or remove fewer faces.',
  tessellate: 'The shape has a face the mesher could not triangulate at this deflection. Try a coarser or finer deflection.',
  importStep: 'The STEP text is malformed, empty, or uses a schema the kernel does not read.',
  importStl: 'The STL bytes are truncated or are neither binary nor ASCII STL.',
  importFile:
    'The file is damaged, is not the format its name says, or uses a feature this reader does not support. Check the file, or export it again.',
  importMesh:
    'The mesh does not close into a solid: a hole, a doubled face, or a non-manifold edge. It is kept as a mesh and cannot be cut or combined.',
  inspectImport: 'The file is damaged, or is not the format it claims to be.',
  exportStep: 'The shape holds no geometry the STEP writer accepts.',
  exportStl: 'The shape is empty, or it has no triangulation at this deflection.',
  history: 'An operation produced an edge or face the history could not match to its inputs.',
  measure: 'The body has no usable geometry, usually because an earlier operation produced an empty result.',
  path: 'The segments do not form one open chain: a point is repeated, a segment has no length, or the path closes on its start.',
  sweep:
    'The profile is not on the path start, the path folds back or meets itself, a bend is tighter than the profile is wide, or the profile lies along the path. Move the profile onto the start, reduce the profile or open the bend.',
  loft: 'The sections differ in count or do not lie in separate planes, or an apex lies in the plane of its neighbouring section. Check the section order and planes.',
  helix: 'The pitch, turns or radius is not a usable size, or the end radius would be zero.',
  thread: 'The diameter, pitch and length do not give a usable ISO profile: the pitch is too large for the diameter, or the clearance is larger than the crest.',
  offsetFaces:
    'The distance moves a face past a neighbouring face, or leaves the body with no wall. Reduce the thickness, or pick faces with room to move.',
  thickenSheet:
    'The thickness is larger than the sheet can take, or the sheet does not bound a volume on that side. Reduce the thickness, or thicken on the other side.',
  draft:
    'A face is parallel to the pull direction, the neutral plane misses the faces, or the angle is too large. Pull along a direction the faces are not parallel to, and keep the angle below 90 degrees.',
  chainSheet:
    'A segment of the chain has no length, the depth is zero, or the chain folds back on itself. Check the curves and the depth.',
};

/** Cause for a value that is missing, not finite, or outside the range the kernel builds. */
export const INPUT_CAUSE =
  'A value is missing, not a finite number, or outside the range the app builds (0.000001 mm to 1 km). Check the number and its unit (mm).';

/** Cause for geometry with no length, area or direction: repeated points, zero-length segments, zero vectors. */
export const DEGENERATE_CAUSE =
  'Two points coincide, or a segment, arc, or vector has no length. Remove the repeated point, or give the vector a length.';

export function likelyCauseFor(feature: string): string {
  return LIKELY_CAUSE[feature] ?? 'The step does not work with these values. Check the parameters, then try a simpler input.';
}

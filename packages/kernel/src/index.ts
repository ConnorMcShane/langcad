/**
 * Public API of @cad/kernel. Import this from the main thread. It does not import occt-wasm: the kernel
 * runs in the worker (./worker.ts), and the client talks to it. No library types are exported (ADR-002).
 */
export { KernelClient, createKernelClient, type KernelClientOptions, type CallOptions, type WorkerLike } from './client.js';
export { KernelError, KERNEL_ERROR_CODES, KERNEL_REASONS, isKernelError, likelyCauseFor, type KernelErrorCode, type KernelReason, type SerializedKernelError } from './errors.js';
export type {
  GeometryKernel,
  KernelCapabilities,
  KernelOp,
  KernelResult,
  HistoryMapping,
  HistoryRelation,
  OutAddr,
  OutSubshape,
  SubshapeAddr,
  ShapeToken,
  Fingerprint,
  TopoType,
} from './contract.js';
export type {
  Vec3,
  Point2,
  PlaneFrame,
  ProfileSegment,
  PathLoop,
  CircleLoop,
  EllipseLoop,
  ProfileLoop,
  PathSegment3,
  PlanarProfile,
  ExtrudeMode,
  BoundingBox,
  Properties,
  TessellationResult,
  SubMeasure,
  SubKind,
  SurfaceData,
  CurveData,
} from './types.js';
export { MIN_LENGTH, MAX_LENGTH } from './validate.js';
export type { ImportFileRequest, ImportInspection, ImportPhase, ImportProgress, ImportFormat, ImportUnits } from './import/types.js';
export type { ImportedPart } from './contract.js';
export { MAX_IMPORT_BYTES, MAX_MESH_TRIANGLES } from './import/limits.js';

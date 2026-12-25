// Public surface of @cad/document. The UI and the AI assistant use DocumentStore and the types
// below; they never call a kernel, a solver or a regenerator directly.

// The language, with the steps it compiles into. Its own package, so that it can be used without the rest.
export * from '@cad/language';

export { DocumentStore, ProgramError, syncInto, type DocumentPreview, type DocumentStoreOptions, type ChangeReason, type StoreEvent } from './store/document-store';
export { DocumentHistory, type Preview, type Transaction, type TransactionOrigin } from './store/history';

export * from './edit/commands';
export * from './edit/planes';
export { addHole, addPattern, addMirror } from './edit/mechanical';
export { newImportFeature, addImportFeature, replaceImportFile, type ImportSource } from './edit/import';
export {
  parseSketchFile,
  sketchFeatureFromImport,
  sketchFormatOf,
  reportOf,
  MAX_SKETCH_IMPORT_BYTES,
  IMPORT_PLANE,
  type ParsedSketchFile,
  type SketchFileOutcome,
  type SketchFileErrorCode,
  type SketchImportReport,
} from './import2d';
export { cableRoute, EASY_BEND, type CableRoute } from './regen/cable-route';
export { POINTS_PER_TURN, type ThreadDrawing } from './regen/thread-drawing';
export { sketchOnFace, resolveFaceForSketch, FACE_ISSUE_CODES, FACE_MESSAGES, TURN_LIMIT_DEGREES, SHORTEST_AXIS_PROJECTION, type FaceSketchOffer, type FaceResolution, type FaceIssueCode, type FacePlaneRef } from './regen/face-plane';
export { seatsOn } from './regen/seats';
export { toLocal } from './regen/copied-edges';
export { renameParameter, deleteParameter, unusedParameters, parameterUsage, dependencyListing, parameterNameIssue, parameterCycle, chainText, rangeIssue, type ParameterUsage, type DependencyEdge } from './params/parameters';

export { Regenerator, type RegenOptions, type RegeneratorDeps, type RegenResult, type RegenRun, type RegenStats, type FeatureState, type BodyState, type RefIssue, type SketchOutput, parameterValues, sketchSolveRequest } from './regen';
export { applyConfiguration } from './regen/configuration';
export { plainReason, GENERAL_KERNEL_WORDS } from './regen/kernel-words';
export { helixPoints, helixStartDirection, type HelixCurve, type HelixSpec } from './regen/kinds/helix';

export { resolveRef, trackShape, topoRefTo, DEFAULT_RESOLVE_OPTIONS, type ResolveResult, type ResolveOptions, type TrackedShape } from './provenance/provenance';
export { indexOfShownKey, shownKeyOf, displayKeysOf, BodyRevisions, type BodyDisplayKeys } from './display/keys';
export { blockWithHolePart, setSampleParameter, SAMPLE_PARAMETERS } from './samples/block-part';

export type * from './contracts/kernel';
export { describeItem, relate, type RawMeasure, type Readout, type Relation, type Unit as MeasureUnit } from './measure/measure';
export { isKernelFailure, KERNEL_ERROR_CODES, type GeometryKernel } from './contracts/kernel';
export { isSketchUnsupported, isSketchSolverFailure, type SketchSolver, type SketchUnsupportedError, type SketchSolverFailure, type SolveOptions, type SolveRequest, type SolveResult, type SolveStatus, type SolveSuspect, type SolveDiagnostic, type SolverEntity, type SolverConstraint, type SolverConstraintKind, type SolverPointSel } from './contracts/solver';

export { serializeProject, serializeProjectFile, parseProject, documentChecksum, importSourceHashes, PROJECT_FORMAT, PROJECT_FORMAT_VERSION, MAX_EXPORT_BLOB_BYTES, ProjectFileError, type ProjectEnvelope, type ProjectFileErrorCode, type ExportBlob, documentOfProgram, type ParsedProject } from './persistence/envelope';
export { MemoryProjectStore, type ProjectStore, type BlobStore, type BlobSummary, type ProjectRecord, type ProjectSummary, type AutosaveRecord, type SnapshotRecord, type SnapshotSummary } from './persistence/project-store';

export { canonicalJson } from './core/canonical';
export { sha256Hex, sha256HexBytes } from './core/sha256';

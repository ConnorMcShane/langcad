// Public surface of @cad/document. The UI and the AI assistant use DocumentStore and the types
// below; they never call a kernel, a solver or a regenerator directly.

export { DOCUMENT_FORMAT, SCHEMA_VERSION, SKETCH_ORIGIN_ID } from './schema/types';
export type * from './schema/types';
export { migrateDocument, SchemaError, type MigrationStep } from './schema/migrate';
export { NEW_KIND_SPECS, NEW_KINDS, KIND_LABELS, isNewKind, kindProblems, bodyFacts, type NewKind, type BodyFacts } from './schema/kinds';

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
export { describePart, PART_GROUPS, partGroups, PART_LIBRARY, partNamed, PART_TABLES, partsInGroup, reachOf, searchParts, ownPartCall, type OwnPart, type PartShape, type FoundPart, type LibraryPart, type Lump, type Opening, type PartGroup, type Port } from './data/part-library';
export { BALL_BEARINGS, INSERT_ROOM, METRIC_SETS, MOTORS, SCREW_LENGTHS, shaftOf, shopName, standardSizes, THREADED_INSERTS, type BallBearing, type MetricSet, type Motor, type ScrewHead, type StandardPartKind, type ThreadedInsert } from './data/standard-parts';
export { cableRoute, EASY_BEND, type CableRoute } from './regen/cable-route';
export { ISO_METRIC_HOLES, ISO_METRIC_HOLE_SOURCES, isoMetricHole, type IsoMetricHole } from './data/iso-metric-holes';
export {
  FIT_TOLERANCE_MM,
  ISO_METRIC_THREADS,
  ISO_METRIC_THREAD_SOURCES,
  MINOR_FACTOR,
  fittingDiameter,
  isoMetricThread,
  minorDiameter,
  sizesFitting,
  type IsoMetricThread,
} from './data/iso-metric-threads';
export { POINTS_PER_TURN, type ThreadDrawing } from './regen/thread-drawing';
export { sketchOnFace, resolveFaceForSketch, frameOnFace, chooseXAxis, projectedAxis, FACE_ISSUE_CODES, FACE_MESSAGES, TURN_LIMIT_DEGREES, SHORTEST_AXIS_PROJECTION, type FaceSketchOffer, type FaceResolution, type FaceIssueCode, type FacePlaneRef } from './regen/face-plane';
export { seatsOn } from './regen/seats';
export { toLocal } from './regen/copied-edges';
export { renameParameter, deleteParameter, unusedParameters, parameterUsage, dependencyListing, parameterNameIssue, parameterCycle, chainText, rangeIssue, type ParameterUsage, type DependencyEdge } from './params/parameters';

export { localToModel, Regenerator, type RegenOptions, type RegeneratorDeps, type RegenResult, type RegenRun, type RegenStats, type FeatureState, type BodyState, type RefIssue, type SketchOutput, sketchSolveRequest } from './regen';
export { applyConfiguration } from './regen/configuration';
export { plainReason, GENERAL_KERNEL_WORDS } from './regen/kernel-words';
export { helixPoints, helixStartDirection, type HelixCurve, type HelixSpec } from './regen/kinds/helix';

export { NO_SIZE_SCOPE, checkSize, closestName, examplesFor, nameCompletions, readsNames, scopeNames, sizeValue, type BrokenName, type SizeCheck, type SizeErrorCode, type SizeScope, type SizeUnit } from './expr';
export { evaluateQuantity, evaluateSource, parseExpression, referencedNames, renameIdentifiers, identifierUses, ExpressionError, type ExprErrorCode, type Value, type Env, type Quantity } from './expr';
export { ANGLE, DIMENSIONLESS, LENGTH, OTHER_UNIT_KINDS, UNITS, unitProblemText, parameterNameRefusal, type Dimension } from './expr';

export { detectProfiles, curvesFromSolved, regionKey, type ProfileAnalysis, type DetectedRegion, type ProfileIssue } from './sketch/profiles';
export { isTextPiece, textContours, type TextShape } from './sketch/text-outline';
export { materialRegions } from './lang/sketch';
export { buildGraph, createsBody, writesBody, findCycles, topologicalOrder, directDependents, featureReferences, type Graph, type GraphIssue } from './graph/graph';
export { resolveRef, trackShape, topoRefTo, DEFAULT_RESOLVE_OPTIONS, type ResolveResult, type ResolveOptions, type TrackedShape } from './provenance/provenance';
export { displayKeysOf, BodyRevisions, type BodyDisplayKeys } from './display/keys';
export { emptyDocument, blockWithHolePart, setSampleParameter, SAMPLE_PARAMETERS } from './samples/block-part';

export * from './lang';
export { COLOURS, gramsOf, MATERIALS, rgbOf, type Material } from './data/materials';

export type * from './contracts/kernel';
export { describeItem, relate, type RawMeasure, type Readout, type Relation, type Unit as MeasureUnit } from './measure/measure';
export { isKernelFailure, KERNEL_ERROR_CODES, type GeometryKernel } from './contracts/kernel';
export { isSketchUnsupported, isSketchSolverFailure, type SketchSolver, type SketchUnsupportedError, type SketchSolverFailure, type SolveOptions, type SolveRequest, type SolveResult, type SolveStatus, type SolveSuspect, type SolveDiagnostic, type SolverEntity, type SolverConstraint, type SolverConstraintKind, type SolverPointSel } from './contracts/solver';

export { serializeProject, serializeProjectFile, parseProject, documentChecksum, importSourceHashes, PROJECT_FORMAT, PROJECT_FORMAT_VERSION, MAX_EXPORT_BLOB_BYTES, ProjectFileError, type ProjectEnvelope, type ProjectFileErrorCode, type ExportBlob, documentOfProgram, type ParsedProject } from './persistence/envelope';
export { MemoryProjectStore, type ProjectStore, type BlobStore, type BlobSummary, type ProjectRecord, type ProjectSummary, type AutosaveRecord, type SnapshotRecord, type SnapshotSummary } from './persistence/project-store';

export { EditError, type Diagnostic, type Span } from './core/diagnostics';
export { canonicalJson } from './core/canonical';
export { sha256Hex, sha256HexBytes } from './core/sha256';
export { FITS } from './expr/evaluate';

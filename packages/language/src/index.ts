// The CAD language by itself. A program is text; `compileProgram` turns it into steps, and `reconcile` turns a change of the steps back
// into text. Nothing here builds a shape: that needs a kernel, and @cad/engine has one.

// The language: see lang/index.ts for its parts.
export * from './lang';
export { sameFeature } from './lang/reconcile';
export { materialRegions, regionsOf } from './lang/sketch';

// The steps a program is compiled into.
export { DOCUMENT_FORMAT, SCHEMA_VERSION, SKETCH_ORIGIN_ID } from './schema/types';
export type * from './schema/types';
export { edgeKeyFromFaces, facesOfEdgeKey } from './schema/edge-keys';
export { emptyDocument } from './schema/empty-document';
export { bodyFacts, isNewKind, KIND_LABELS, kindProblems, NEW_KIND_SPECS, NEW_KINDS, type BodyFacts, type NewKind } from './schema/kinds';
export { migrateDocument, SchemaError, type MigrationStep } from './schema/migrate';

// Sizes: numbers with units, names and sums.
export {
  ANGLE,
  checkSize,
  closestName,
  DIMENSIONLESS,
  dimEquals,
  evaluateQuantity,
  evaluateSource,
  examplesFor,
  ExpressionError,
  formatDimension,
  identifierUses,
  isValidParameterName,
  LENGTH,
  nameCompletions,
  NO_SIZE_SCOPE,
  OTHER_UNIT_KINDS,
  parameterNameRefusal,
  parseExpression,
  readsNames,
  referencedNames,
  renameIdentifiers,
  scopeNames,
  sizeValue,
  unitProblemText,
  UNITS,
  type BrokenName,
  type Dimension,
  type Env,
  type ExprErrorCode,
  type Quantity,
  type SizeCheck,
  type SizeErrorCode,
  type SizeScope,
  type SizeUnit,
  type Value,
} from './expr';
export { FITS } from './expr/evaluate';

// What can be bought, and what things are made of.
export { ISO_METRIC_HOLE_SOURCES, ISO_METRIC_HOLES, isoMetricHole, type IsoMetricHole } from './data/iso-metric-holes';
export {
  FIT_TOLERANCE_MM,
  fittingDiameter,
  ISO_METRIC_THREAD_SOURCES,
  ISO_METRIC_THREADS,
  isoMetricThread,
  MINOR_FACTOR,
  minorDiameter,
  sizesFitting,
  type IsoMetricThread,
} from './data/iso-metric-threads';
export { COLOURS, gramsOf, MATERIALS, rgbOf, type Material } from './data/materials';
export {
  describePart,
  ownPartCall,
  PART_GROUPS,
  PART_LIBRARY,
  PART_TABLES,
  partGroups,
  partNamed,
  partsInGroup,
  reachOf,
  searchParts,
  type Cut,
  type FoundPart,
  type LibraryPart,
  type Lump,
  type Opening,
  type OwnPart,
  type PartGroup,
  type PartShape,
  type Port,
} from './data/part-library';
export {
  BALL_BEARINGS,
  INSERT_ROOM,
  METRIC_SETS,
  MOTORS,
  SCREW_LENGTHS,
  shaftOf,
  shopName,
  standardSizes,
  THREADED_INSERTS,
  type BallBearing,
  type MetricSet,
  type Motor,
  type ScrewHead,
  type StandardPartKind,
  type ThreadedInsert,
} from './data/standard-parts';

// Planes in space.
export {
  chooseXAxis,
  frameOnFace,
  localToModel,
  offsetFrame,
  ORIGIN_FRAMES,
  projectedAxis,
  unitVector,
  yDirOf,
  type PlaneFrame,
  type V2,
  type V3,
} from './geometry/frames';

// Outlines from the curves of a sketch.
export type { FlatEntity } from './sketch/flat';
export {
  curvesFromSolved,
  detectProfiles,
  ellipseOutline,
  ellipsesFromSolved,
  regionKey,
  sortedUnique,
  type DetectedLoop,
  type DetectedRegion,
  type LoopPiece,
  type ProfileAnalysis,
  type ProfileIssue,
  type SolvedCurve,
  type SolvedEllipse,
} from './sketch/profiles';
export { isTextPiece, textContours, textCurves, type TextShape } from './sketch/text-outline';

// What depends on what.
export {
  buildGraph,
  consumesBodies,
  createsBody,
  directDependents,
  dirtyClosure,
  featureNode,
  featureReferences,
  findCycles,
  paramNode,
  topologicalOrder,
  writesBody,
  type Graph,
  type GraphIssue,
} from './graph/graph';

// Errors.
export { EditError, type Diagnostic, type Span } from './core/diagnostics';

// What the modelling controller shows, takes and answers.

import {
  type BodyState,
  type Diag,
  type FacePlaneRef,
  type FaceResolution,
  type FaceSketchOffer,
  type FeatureState,
  type GeometryKernel,
  type HelixCurve,
  type Id,
  type ModelDocument,
  type ParamKind,
  type PlaneFrame,
  type PlaneRef,
  type ShapeToken,
  type SheetMark,
  type SketchImportReport,
  type SketchOutput,
  type SketchSolver,
  type TessellationQuality,
  type ThreadDrawing,
  type TopoRef,
  type TransactionOrigin,
  type Value,
} from '@cad/document';
import type { SeenAs } from '@cad/engine/looks';
import type { Mechanism } from '@cad/engine/moving';
import type { StoreApi } from 'zustand/vanilla';
import type { TopoPick } from '../model/selection';
import type { ImportProgress } from '@cad/kernel';
import type { BodyCatalogStore } from '../viewport/body-catalog';
import type { ImportBlobStore, ImportInput, SketchFileInput } from './import-blobs';
import type { SketchDragPort } from './sketch-drag-port';

/** The document as the project layer sees it. Structurally the same as the persistence package's DocumentSource. */
export interface ModellingDocumentSource {
  /** Monotonic. Rises on every committed document change (edit, undo, redo, commit and load). */
  readonly revision: number;
  serialize(savedAt: string): string;
  subscribe(listener: () => void): () => void;
}

/** A problem the user should see. `featureId` names the feature when the problem belongs to one. */
export interface ModellingError {
  readonly source: 'feature' | 'edit' | 'tessellation' | 'input';
  readonly code: string;
  readonly message: string;
  /** What most likely caused it, from the kernel or the feature layer. Shown with the message. */
  readonly likelyCause?: string;
  readonly featureId?: Id;
}

/** The result of a feature or parameter operation. A refusal carries the reason in words. */
/** The result of replacing the model's program text: the errors say where in the text they are. */
export type ProgramResult = OpResult & { readonly diagnostics?: readonly Diag[] };

export type OpResult = { readonly ok: true } | { readonly ok: false; readonly message: string; readonly code: string };

/** The result of a DXF or SVG import: what was read and what was skipped, or the refusal in words (P8-05). */
export type SketchImportResult = { readonly ok: true; readonly report: SketchImportReport } | { readonly ok: false; readonly message: string; readonly code: string };

/** A body the viewport shows: its revision and how many keyed positions it has. */
export interface PublishedBody {
  readonly revision: number;
  readonly faces: number;
  readonly edges: number;
  readonly vertices: number;
}

/** A proposed change that is shown in the viewport but not yet committed. */
export interface PreviewState {
  readonly id: string;
  readonly label: string;
  /** 'ok' when every feature of the proposed document builds; 'failed' when one does not (the committed bodies stay shown). */
  readonly status: 'ok' | 'failed';
  /** The proposed document: the names of its features are what the parts list shows while the preview is up. */
  readonly document: ModelDocument;
  /** The state of each feature in the proposed document. */
  readonly features: Readonly<Record<Id, FeatureState>>;
  /** The sketches of the proposed run: solved points, radii and regions (P3-02: the sketch host reads its solve from here). */
  readonly sketches: ReadonlyMap<Id, SketchOutput>;
  /** The frames of the reference planes of the proposed run. */
  readonly planes: ReadonlyMap<Id, PlaneFrame>;
  /** The curves of the helices of the proposed run (P7-02). A helix has no body; the view draws it. */
  readonly helices: ReadonlyMap<Id, HelixCurve>;
  /** The drawn threads of the proposed run: the helix line of each drawn thread (P7-03). */
  readonly threads: ReadonlyMap<Id, ThreadDrawing>;
  /** The first problem in document order, or null. */
  readonly error: ModellingError | null;
}

export type PreviewOutcome =
  | { readonly status: 'shown'; readonly preview: PreviewState }
  /** The change does nothing, so there is nothing to show. Any earlier preview was dropped. */
  | { readonly status: 'unchanged' }
  /** A newer preview replaced this one before it finished. Nothing was shown. */
  | { readonly status: 'superseded' }
  /** The change cannot be made. Nothing was shown, and the reason is in `message`. */
  | { readonly status: 'refused'; readonly code: string; readonly message: string };

export interface ModellingState {
  /** The document as edited so far, including changes the last run has not shown yet. */
  readonly document: ModelDocument;
  /** Rises on every document change (edit, undo, redo). */
  readonly revision: number;
  /** True while an edit, a regeneration, a preview or a tessellation is in flight. */
  readonly busy: boolean;
  /** When the current busy period began (ms since epoch), or null when idle. The UI offers Cancel after a second. */
  readonly busySince: number | null;
  /** 'empty': no features. 'ok': every feature built. 'failed': a feature failed; the last valid bodies stay shown. */
  readonly status: 'empty' | 'ok' | 'failed';
  /** The state of each feature in the latest committed run. Empty before the first run. */
  readonly features: Readonly<Record<Id, FeatureState>>;
  /** The first problem in document order, or null. */
  readonly error: ModellingError | null;
  /** The bodies the viewport shows, by body id. */
  readonly bodies: Readonly<Record<Id, PublishedBody>>;
  /** The sketches of the latest committed run: their regions (profiles) and solved geometry. */
  readonly sketches: ReadonlyMap<Id, SketchOutput>;
  /** The drawn threads of the latest committed run: the helix line of each drawn thread (P7-03). */
  readonly threads: ReadonlyMap<Id, ThreadDrawing>;
  /** The frame of each reference plane of the latest committed run, by feature id. */
  readonly planes: ReadonlyMap<Id, PlaneFrame>;
  /** The curve of each helix of the latest committed run, by feature id (P7-02). */
  readonly helices: ReadonlyMap<Id, HelixCurve>;
  /** How the bodies on screen may move, from the joints of the program. */
  readonly mechanism: Mechanism;
  /** The material and colour of the bodies, from the look lines of the program. */
  readonly looks: ReadonlyMap<Id, SeenAs>;
  /** The sizes and notes that were added to the drawings, in the order of the program. */
  readonly sheet: readonly SheetMark[];
  /** The value of each parameter in the latest committed run, by parameter id. Empty before the first run. */
  readonly paramValues: ReadonlyMap<Id, Value>;
  /** Why a parameter's expression could not be evaluated, by parameter id. */
  readonly paramIssues: Readonly<Record<Id, string>>;
  /** The active preview, or null. */
  readonly preview: PreviewState | null;
  /** True after the user cancelled a rebuild: the document has the edit, the shown model is the last completed one. */
  readonly rebuildCancelled: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** How many times the kernel worker was replaced in this session. */
  readonly kernelRestarts: number;
  /** The phase of the import that is running, or null. Cancelling it is cancelRebuild(). */
  readonly importProgress: ImportProgress | null;
}

export interface ModellingOptions {
  readonly kernel: GeometryKernel;
  readonly solver: SketchSolver;
  readonly catalog: BodyCatalogStore;
  readonly document?: ModelDocument;
  /** Feature results the store keeps for reuse. Older ones are evicted and their tokens freed. Default: the store's. */
  readonly cacheLimit?: number;
  /** Tessellation quality for a body. Default: see defaultQuality. */
  readonly quality?: (bounds: BodyState['bounds']) => TessellationQuality;
  /** Stops the kernel worker now, failing its requests with the reason. Returns false when no worker was running. */
  readonly restartKernel?: (reason: string) => boolean;
  /** Keeps imported files and reads them back. Without it an import is refused, in words (P7-04). */
  readonly blobs?: ImportBlobStore;
  /** Told each phase of an import while it runs, and null when it ends. Returns the unsubscribe function. */
  readonly importProgress?: (listener: (progress: ImportProgress | null) => void) => () => void;
}

/** A body of the last valid model, with the kernel token that holds it. Tokens are valid only in `sessionId`'s kernel. */
export interface BuiltBody {
  readonly bodyId: Id;
  /** The name the Bodies list shows: the name of the feature that made the body. */
  readonly name: string;
  readonly token: ShapeToken;
  readonly sessionId: string;
  readonly bounds: BodyState['bounds'];
}

/**
 * The model an export reads. `status` is the latest run's: 'failed' means a feature failed and `bodies` are the last
 * valid model, which is still on screen. `kernel` is the kernel the tokens belong to; read it with the bodies.
 */
export interface BuiltModel {
  readonly status: 'empty' | 'ok' | 'failed';
  /** Set when status is 'failed': the feature (when known, with its name) and the problem in words. */
  readonly failure: { readonly featureId: Id | null; readonly featureName: string | null; readonly message: string; readonly likelyCause?: string } | null;
  readonly bodies: readonly BuiltBody[];
  readonly kernel: GeometryKernel;
  /** True while an edit, regeneration or tessellation is in flight. Call settled() first to read a finished model. */
  readonly busy: boolean;
}

/** The label of a sketch's preview (the document-sketch host uses it), so the controller can tell it from a feature dialog's. */
export const SKETCH_PREVIEW_LABEL = 'Edit sketch';

export interface ModellingController {
  readonly store: StoreApi<ModellingState>;
  /** The solver's drag session for sketches, or null when the solver has none. Used by the sketch host (P3-11). */
  readonly sketchDrag: SketchDragPort | null;
  getState(): ModellingState;
  edit(label: string, change: (doc: ModelDocument) => ModelDocument, origin?: TransactionOrigin): Promise<boolean>;
  preview(label: string, change: (doc: ModelDocument) => ModelDocument): Promise<PreviewOutcome>;
  commitPreview(): Promise<OpResult>;
  discardPreview(): void;
  cancelRebuild(): void;
  rebuild(): Promise<OpResult>;
  setParameter(name: string, expr: string): Promise<boolean>;
  /** Sets a length parameter from text the user typed: parsed, converted to mm and range-checked. Refusals change nothing. */
  setLengthParameter(name: string, text: string): Promise<boolean>;
  addParameter(name: string, kind: ParamKind, expr: string): Promise<OpResult>;
  renameParameter(paramId: Id, name: string): Promise<OpResult>;
  setParameterExpression(paramId: Id, expr: string): Promise<OpResult>;
  /** Sets a parameter's slider limits and step (canonical units). An omitted field is cleared. */
  setParameterLimits(paramId: Id, limits: { readonly min?: number; readonly max?: number; readonly step?: number }): Promise<OpResult>;
  /** Design variants: add one, make one active (the base is 'default'), or set/clear one parameter's value in a variant. */
  addVariant(name: string): Promise<OpResult>;
  setActiveVariant(configurationId: Id): Promise<OpResult>;
  setVariantOverride(paramId: Id, expr: string | null): Promise<OpResult>;
  deleteParameter(paramId: Id): Promise<OpResult>;
  renameFeature(featureId: Id, name: string): Promise<OpResult>;
  /**
   * Adds an Import feature for a file: the bytes go to the file store, the feature names them by hash, and the model is
   * rebuilt. Refused in words when the file is too large or the store is not available.
   */
  addImport(input: ImportInput, index?: number): Promise<OpResult>;
  /** Points an Import feature at another file (its features are rebuilt from the new file). */
  replaceImport(featureId: Id, input: ImportInput): Promise<OpResult>;
  /**
   * Adds a sketch made from a DXF or SVG file (P8-05): its lines, arcs and circles are sketch entities on `plane` (the XY
   * plane by default), and the file is kept in the file store. One undo step. Refused in words when the file cannot be read;
   * the report says what was read, and what was skipped.
   */
  importSketch(input: SketchFileInput, plane?: PlaneRef, index?: number): Promise<SketchImportResult>;
  /** Puts a sketch on another plane: an origin plane, or a flat face of a body (P3-07b). One undo step. Refused in words otherwise. */
  changeSketchPlane(sketchId: Id, plane: PlaneRef): Promise<OpResult>;
  setSuppressed(featureId: Id, suppressed: boolean): Promise<OpResult>;
  /** Deletes a feature. With `cascade`, the features that use it are deleted too. Refused, and nothing changes, without it. */
  deleteFeature(featureId: Id, cascade: boolean): Promise<OpResult>;
  /** Deletes whole parts: a delete part step is added at the end of the tree (P7-01). Suppressing or deleting that step brings them back. */
  deletePart(bodyIds: readonly Id[]): Promise<OpResult>;
  moveFeature(featureId: Id, toIndex: number): Promise<OpResult>;
  /** Puts the rollback bar after a feature, or at the end of the tree when null. */
  setRollback(featureId: Id | null): Promise<OpResult>;
  loadSample(): Promise<boolean>;
  /** The model as program text (ADR-019): the text a save writes, and the text the assistant and the Program pane edit. */
  programSource(): string;
  /** Replaces the model by an edited program, as one undo step. A program with errors changes nothing and returns them. */
  applyProgram(source: string, label: string, origin: 'user' | 'ai'): Promise<ProgramResult>;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  /** Replaces the document with a stored project (its text, already checked by the project layer). Clears the undo history. */
  loadProject(text: string): Promise<OpResult>;
  /**
   * Holds the document for a reason (for example a project switch): every change is refused, with the reason in the
   * error, until the returned release is called. Resolves once the edits already started have finished. One holder at a
   * time. The assistant's changes (P6-02) pass through the same check.
   */
  hold(reason: string): Promise<DocumentHold>;
  /**
   * Makes the changes wait until `until` resolves. A change started before then (an edit, a preview, undo, a parameter or
   * feature operation, the sample part) runs after it, on the document as it is then. The project layer uses this while
   * a project opens, so an early click is kept and is not replaced by the opened project. Loads (loadProject, hold) are
   * not held back: the opening itself loads the project.
   */
  deferChanges(until: Promise<void>): void;
  /** The document as the persistence layer sees it: a revision that rises on every change, and the project text. */
  documentSource(): ModellingDocumentSource;
  topoRef(bodyId: Id, kind: 'face' | 'edge', index: number): TopoRef | undefined;
  /** The sketch offer for a face of a shown body (P3-07b): its plane and frame, or the sentence for why not. Pure: the document decides. */
  sketchOnFace(bodyId: Id, faceIndex: number): FaceSketchOffer;
  /** The frame of a sketch on a face, as its body is now, or the reason the face cannot be found. */
  faceSketchFrame(plane: FacePlaneRef): FaceResolution;
  /** The bodies of the last valid model with their tokens, the kernel they live in, and the latest run's status. */
  builtModel(): BuiltModel;
  /**
   * Opens the input view for a dialog: the bodies just before the feature (the committed model when featureId is null,
   * the model with the feature and everything after it removed otherwise). Resolves with an error when it cannot be built.
   */
  beginInput(featureId: Id | null): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
  /** Closes the input view. The committed model is shown again. */
  endInput(): void;
  /** The ids of the bodies of the input view, in the order the model lists them. Empty when no input is open. */
  inputBodyIds(): readonly Id[];
  /** Shows the result of the active preview (true) or the input bodies (false). */
  setResultShown(shown: boolean): void;
  /** A topology reference for a pick of the input body, by its key. Undefined when the key is not in the input. */
  inputTopoRef(bodyId: Id, kind: 'face' | 'edge', key: string): TopoRef | undefined;
  /** The picks in the input body that match stored references (used to show a feature's edges when it is edited). */
  inputPicksFor(kind: 'face' | 'edge', refs: readonly TopoRef[], target?: Id): TopoPick[];
  /** The topology reference of an edge of an input body, by its index in that body (P7-06: a sweep's path edges). */
  inputEdgeRef(bodyId: Id, index: number): TopoRef | undefined;
  settled(): Promise<void>;
  reportKernelCrash(): void;
  dispose(): Promise<void>;
}

/** Chordal tolerance 0.05 % of the body's diagonal, and never below 5 µm. Angular deflection 0.35 rad. */
/** The holder's handle: release() ends the hold. load() replaces the document while held (the holder's own load). */
export interface DocumentHold {
  release(): void;
  load(text: string): Promise<OpResult>;
}

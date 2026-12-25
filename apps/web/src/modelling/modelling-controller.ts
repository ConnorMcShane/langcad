// The modelling controller: the app-level owner of the document, the kernel and the viewport's bodies.
// It is plain TypeScript with no React, so the UI, the AI assistant and the tests all use the same calls.
//
// What it owns:
//   - the DocumentStore: one undo step per edit, incremental regeneration, supersession;
//   - the kernel, injected by the caller (KernelGeometry over the worker in the app);
//   - tessellation: each body the shown run has is tessellated in the worker, and its display mesh is published to the
//     body catalog the viewport reads. A body is replaced only when its new mesh is ready, so the last valid model
//     stays on screen while a change is computed;
//   - previews: a dialog's proposed change is shown as the bodies it would produce, and is committed or discarded as
//     one step. Discarding puts the committed bodies back.
//
// What it guarantees:
//   - a result from a superseded run is dropped: its body state is no longer wanted, so its tessellation is ignored;
//   - a feature that fails leaves the last valid bodies published, and the feature's state and the error are reported;
//   - a body that leaves the model is removed from the catalog, which frees its viewport resources;
//   - keys come from the document (display/keys.ts), so the viewport can follow a selection across a regeneration;
//   - cancelRebuild() stops the kernel worker at once. The document keeps the edit, the last completed model stays on
//     screen, and rebuild() builds it again.
//
// Public interface:
//   store                          read-only Zustand store of ModellingState (subscribe with useStore)
//   getState()                     the current ModellingState
//   edit(label, change, origin?)   one undoable edit: change returns the next document. Resolves once shown.
//   preview(label, change)         a proposed edit, shown but not committed. Resolves with the preview or a refusal.
//   commitPreview() / discardPreview()  make the active preview one undo step, or drop it.
//   cancelRebuild()                stops a long rebuild: discards a preview, restarts the kernel, keeps the last model.
//   rebuild()                      builds the current document again (after a cancel, or to retry a failure).
//   setParameter(name, expr)       edits one parameter's expression, for example '25 mm'
//   setLengthParameter(name, text) parses typed text ('1 in', '2.5 cm', '25') to mm, range-checks, then sets it
//   loadSample()                   the block with hole and fillet, into an empty document. One undo step.
//   undo() / redo()                one step back or forward. Resolves once shown.
//   loadProject(text)              replaces the document with a stored project text. Clears undo. Used by the project layer.
//   documentSource()               revision, serialize and subscribe for autosave (the project layer's DocumentSource)
//   feature and parameter operations  rename, suppress, delete (with cascade), move, roll back; add, rename, delete and
//                                  set the expression of parameters. Each is one undo step and returns OpResult.
//   topoRef(bodyId, kind, index)   a topology reference to a face or edge of a shown body, or undefined
//   builtModel()                   the last valid model's bodies with their kernel tokens, for export (read-only)
//   settled()                      resolves when no edit, regeneration or tessellation is in flight
//   reportKernelCrash()            called when the kernel worker was replaced (counted in the state)
//   dispose()                      removes the bodies, releases the tokens and stops the worker

import type { SheetMark } from '@cad/document';
import { looksIn, type SeenAs } from '@cad/engine/looks';
import { jointsOf, NOTHING_MOVES, type Mechanism } from '@cad/engine/moving';
import { compileProgram, ProgramError, type Diag } from '@cad/document';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ThreadDrawing } from '@cad/document';
import { IMPORT_PLANE, parseSketchFile, reportOf, sketchFeatureFromImport, type SketchImportReport } from '@cad/document';
import type { TopoPick } from '../model/selection';
import {
  plainReason,
  BodyRevisions,
  DocumentStore,
  EditError,
  addFeature,
  addParameter,
  blockWithHolePart,
  deleteFeature,
  deleteParameter,
  displayKeysOf,
  emptyDocument,
  isKernelFailure,
  moveFeature,
  parameterUsage,
  renameFeature,
  setSketchPlane,
  addImportFeature,
  newImportFeature,
  replaceImportFile,
  MAX_EXPORT_BLOB_BYTES,
  type ImportSource,
  renameParameter,
  setParameterExpr,
  setParameterLimits,
  addConfiguration,
  setActiveConfiguration,
  setConfigurationOverride,
  setRollback,
  setSuppressed,
  topoRefTo,
  type BodyState,
  type FeatureState,
  type GeometryKernel,
  type Id,
  type ModelDocument,
  type ParamKind,
  type RegenRun,
  type ShapeToken,
  type SketchOutput,
  type SketchSolver,
  type StoreEvent,
  type TessellationQuality,
  type TopoRef,
  type TransactionOrigin,
  type Value,
} from '@cad/document';
import {
  FACE_MESSAGES,
  resolveFaceForSketch,
  sketchOnFace,
  type FaceResolution,
  type FacePlaneRef,
  type FaceSketchOffer,
  type HelixCurve,
  type PlaneFrame,
  type PlaneRef,
} from '@cad/document';
import type { ImportProgress } from '@cad/kernel';
import type { BodyCatalogStore } from '../viewport/body-catalog';
import type { ImportBlobStore, ImportInput, SketchFileInput } from './import-blobs';
import { buildDisplayMesh } from './display-mesh-builder';
import { formatMm, parseLengthMm } from './length-input';
import { plainFailure } from './feature-model';
import { sketchDragPortFor, type SketchDragPort } from './sketch-drag-port';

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
  inputPicksFor(kind: 'face' | 'edge', refs: readonly TopoRef[]): TopoPick[];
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

/** The sentence shown when a change is refused because the document is held. */
function heldMessage(reason: string): string {
  return `Edits are paused while ${reason}. They can be made again once it is done.`;
}

export function defaultQuality(bounds: BodyState['bounds']): TessellationQuality {
  const d = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]);
  return { linear: Math.max(0.005, d * 0.0005), angular: 0.35 };
}

/** A body on screen: the state it was built from, its revision and its key counts. */
interface Shown {
  readonly state: BodyState;
  readonly body: PublishedBody;
}

/** Words for an edit error code. The message is kept for anything not listed, and it never shows internal names. */
export function plainEditMessage(code: string, message: string): string {
  switch (code) {
    case 'BAD_INDEX':
      return 'That position is not in the feature tree.';
    case 'CHANGES_BODY_INPUT':
      return 'Moving the feature there would change the body another feature builds on. Choose a different position.';
    case 'BEFORE_DEPENDENCY':
      return 'That feature uses a feature below this position. Choose a position after it.';
    case 'CYCLE':
      return 'That would make two features depend on each other. Change the references first.';
    case 'BAD_NAME':
      return 'Give the feature a name.';
    case 'NO_SUCH_FEATURE':
      return 'That feature no longer exists.';
    case 'NO_SUCH_PARAMETER':
      return 'That parameter no longer exists.';
    case 'DUPLICATE_NAME':
      return 'Another parameter already has that name.';
    case 'INVALID_NAME':
      return 'Use letters, digits and underscores for a name, and do not start with a digit.';
    case 'PARAMETER_IN_USE':
      return 'This parameter is still used. Remove those uses first.';
    case 'NO_PROFILE':
    case 'NO_TARGET':
      return 'Choose the profile or body this feature needs.';
    default:
      return message;
  }
}

function errorMessage(err: unknown): { code: string; message: string; likelyCause?: string } {
  if (err instanceof EditError) return { code: err.code, message: plainEditMessage(err.code, err.message) };
  if (isKernelFailure(err)) {
    const cause = (err as { likelyCause?: unknown }).likelyCause;
    // The kernel's own text is for developers: the user gets the plain sentence for its reason.
    return { code: err.code, message: plainReason((err as { reason?: unknown }).reason), ...(typeof cause === 'string' ? { likelyCause: cause } : {}) };
  }
  if (err instanceof Error) return { code: 'INTERNAL', message: err.message };
  return { code: 'INTERNAL', message: String(err) };
}

export function createModellingController(options: ModellingOptions): ModellingController {
  const { kernel, solver, catalog } = options;
  const quality = options.quality ?? defaultQuality;
  const revisions = new BodyRevisions();
  const blobStore = options.blobs;
  const store = new DocumentStore({
    kernel,
    solver,
    document: options.document ?? emptyDocument(),
    ...(options.cacheLimit !== undefined ? { cacheLimit: options.cacheLimit } : {}),
    ...(blobStore ? { blobs: (sha256: string) => blobStore.read(sha256) } : {}),
  });
  const unsubscribeImport = options.importProgress?.((progress) => {
    ctl.setState({ importProgress: progress });
  });

  /** The bodies the viewport should show, by id. Set by the committed run, or by the active preview. */
  let wanted = new Map<Id, BodyState>();
  /** The last committed run whose bodies were shown. A discarded preview returns to it. */
  let committedBodies = new Map<Id, BodyState>();
  /** The bodies a dialog picks from: the model just before its feature. Null when no dialog is open. */
  let inputBodies: Map<Id, BodyState> | null = null;
  /** The bodies of the active preview, or null when there is none. */
  /** Rises on each discard. A preview that was started before a discard is dropped when it finishes. */
  let previewGeneration = 0;
  let previewBodies: Map<Id, BodyState> | null = null;
  /** Whether the result is on screen. Dialogs show the input until the user asks for the result. */
  let resultShown = true;
  /** Bodies on screen. */
  const shown = new Map<Id, Shown>();
  /** Tessellations in progress, by body id, each for one state. */
  const inFlight = new Map<Id, BodyState>();
  /** Edits, undo, redo and previews in progress. They run regenerations, so they count as busy. */
  let busyCalls = 0;
  let kernelRestarts = 0;
  /** Set by a Cancel: the crash its restart causes is one restart already counted, so it is not counted again. */
  let crashFromCancel = false;
  let disposed = false;
  /** Why the document is held (see hold), or null. While held, every change is refused. */
  let holdReason: string | null = null;
  /** The deferral set by deferChanges, or null. Changes wait for it; it clears itself when it resolves. */
  let deferred: Promise<void> | null = null;
  const waitDeferred = async (): Promise<void> => {
    while (deferred !== null) await deferred;
  };
  let cancelRequested = false;
  let committing = false;
  let waiters: (() => void)[] = [];

  const first = store.document;
  const ctl = createStore<ModellingState>()(() => ({
    document: first,
    revision: store.revision,
    busy: false,
    busySince: null,
    status: first.features.length === 0 ? 'empty' : 'ok',
    features: {},
    error: null,
    bodies: {},
    sketches: new Map(),
    threads: new Map(),
    planes: new Map(),
    helices: new Map(),
    mechanism: NOTHING_MOVES,
    looks: new Map(),
    sheet: [],
    paramValues: new Map(),
    paramIssues: {},
    preview: null,
    rebuildCancelled: false,
    canUndo: false,
    canRedo: false,
    kernelRestarts: 0,
    importProgress: null,
  }));
  const patch = (p: Partial<ModellingState>) => ctl.setState(p);

  const refreshBusy = () => {
    const busy = busyCalls > 0 || inFlight.size > 0;
    const cur = ctl.getState();
    if (cur.busy !== busy) patch({ busy, busySince: busy ? Date.now() : null });
    if (!busy && waiters.length > 0) {
      const ready = waiters;
      waiters = [];
      for (const resolve of ready) resolve();
    }
  };

  const publishBodies = () => {
    const bodies: Record<Id, PublishedBody> = {};
    for (const [id, s] of shown) bodies[id] = s.body;
    patch({ bodies });
  };

  /** The first problem in document order. A blocked feature is a consequence of another, so it is not reported. */
  const firstError = (run: RegenRun): ModellingError | null => {
    for (const f of store.document.features) {
      const s = run.current.features.get(f.id);
      if (!s) continue;
      switch (s.state) {
        case 'error':
          return {
            source: 'feature',
            code: s.kernelCode ?? s.code,
            message: `${f.name}: ${plainFailure(s.message, f.name)}`,
            ...(s.likelyCause ? { likelyCause: s.likelyCause } : {}),
            featureId: f.id,
          };
        case 'referenceIssue':
          return {
            source: 'feature',
            code: 'REFERENCE_ISSUE',
            message: `${f.name}: ${s.issues.length} selected ${s.issues.length === 1 ? 'edge or face is' : 'edges or faces are'} no longer found`,
            featureId: f.id,
          };
        case 'unsupported':
          return { source: 'feature', code: 'UNSUPPORTED', message: `${f.name}: ${s.kind} is not available in this version`, featureId: f.id };
        case 'cycle':
          return { source: 'feature', code: 'CYCLE', message: `${f.name}: two features depend on each other`, featureId: f.id };
        default:
          break;
      }
    }
    return null;
  };

  const removeBody = (id: Id) => {
    catalog.getState().removeBody(id);
    shown.delete(id);
    revisions.forget(id);
  };

  const tessellateAndPublish = async (id: Id, state: BodyState): Promise<void> => {
    inFlight.set(id, state);
    refreshBusy();
    try {
      const q = quality(state.bounds);
      const tess = await kernel.tessellate(state.token, q);
      // Superseded: the body is no longer wanted in this state. The result is dropped without a trace.
      if (disposed || wanted.get(id) !== state) return;
      const revision = revisions.revisionOf(id, state);
      const keys = displayKeysOf(state, tess, revision);
      const mesh = buildDisplayMesh({ bodyId: id, chordTolerance: q.linear, tessellation: tess, keys, tracked: state.tracked });
      const problems = catalog.getState().putBody(mesh);
      if (problems.length > 0) {
        patch({ error: { source: 'tessellation', code: 'MESH_INVALID', message: problems[0]! } });
        return;
      }
      shown.set(id, {
        state,
        body: { revision, faces: keys.faces.length, edges: keys.edges.length, vertices: keys.vertices.length },
      });
      publishBodies();
    } catch (err) {
      if (disposed || wanted.get(id) !== state) return;
      // The kernel was stopped (a cancel or a crash). The shown mesh stays; the next rebuild gives new states to show.
      if (isKernelFailure(err) && err.code === 'WORKER_CRASHED') return;
      const e = errorMessage(err);
      patch({ error: { source: 'tessellation', code: e.code, message: e.message } });
    } finally {
      if (inFlight.get(id) === state) inFlight.delete(id);
      refreshBusy();
    }
  };

  /** Shows the bodies the current view calls for: the input while a dialog is picking, else the result, else the committed model. */
  const refreshDisplay = () => {
    if (inputBodies && !resultShown) showBodies(inputBodies);
    else showBodies(previewBodies ?? committedBodies);
  };

  /** Makes `next` the set of bodies on screen: removes the ones that left, and tessellates the ones whose state is new. */
  const showBodies = (next: Map<Id, BodyState>) => {
    wanted = next;
    for (const id of [...shown.keys()]) if (!wanted.has(id)) removeBody(id);
    for (const [id, state] of wanted) {
      if (shown.get(id)?.state === state) continue;
      if (inFlight.get(id) === state) continue;
      void tessellateAndPublish(id, state);
    }
    publishBodies();
    refreshBusy();
  };

  const programText = (): string => {
    try {
      return store.source;
    } catch {
      return '';
    }
  };

  const sheetMarks = (): readonly SheetMark[] => {
    const text = programText();
    return /\bdrawing_(size|note)\(/.test(text) ? compileProgram(text).sheet : [];
  };

  /** The joints are only in the program text, so they are read from it. */
  const movingParts = (run: RegenRun['current']): Mechanism => {
    try {
      return /\b(hinge|slider|gears|explode)\(/.test(store.source) ? jointsOf(compileProgram(store.source), run) : NOTHING_MOVES;
    } catch {
      // A model that cannot be written as text has no joints.
      return NOTHING_MOVES;
    }
  };

  /** Shows the bodies of a committed run. The viewport shows the last fully valid run; the current one may be failing. */
  const applyRun = (run: RegenRun) => {
    const features: Record<Id, FeatureState> = {};
    for (const [id, s] of run.current.features) features[id] = s;
    const status = store.document.features.length === 0 ? 'empty' : run.current.status === 'ok' ? 'ok' : 'failed';
    const paramIssues: Record<Id, string> = {};
    for (const [id, d] of run.current.paramIssues) paramIssues[id] = d.message;
    committedBodies = new Map(run.viewport?.bodies ?? []);
    patch({
      features,
      status,
      error: firstError(run),
      sketches: run.current.sketches,
      threads: run.current.threads,
      planes: run.current.planes,
      helices: run.current.helices,
      mechanism: run.current.status === 'ok' ? movingParts(run.current) : NOTHING_MOVES,
      looks: looksIn(programText()),
      sheet: sheetMarks(),
      paramValues: run.current.paramValues,
      paramIssues,
      rebuildCancelled: false,
    });
    refreshDisplay();
  };

  const unsubscribe = store.subscribe((event: StoreEvent) => {
    if (disposed) return;
    if (event.type === 'document') {
      patch({ document: store.document, revision: store.revision, canUndo: store.canUndo, canRedo: store.canRedo });
      return;
    }
    if (event.type === 'preview') {
      // A preview dropped by the store (an edit, undo or load replaced it) puts the committed model back.
      if (event.preview === null && !committing && ctl.getState().preview !== null) {
        patch({ preview: null });
        previewBodies = null;
        refreshDisplay();
      }
      return;
    }
    // Only the result of the latest revision is shown. The store already drops superseded runs; this keeps the
    // rule local, so it holds whatever the store does.
    if (event.type === 'result' && event.revision === store.revision) applyRun(event.run);
  });

  /** Runs one store call as busy, and reports its failure in the state instead of throwing. */
  const call = async (work: () => Promise<unknown>, allowedWhileHeld = false): Promise<boolean> => {
    if (holdReason !== null && !allowedWhileHeld) {
      patch({ error: { source: 'edit', code: 'HELD', message: heldMessage(holdReason) } });
      return false;
    }
    busyCalls++;
    refreshBusy();
    try {
      await work();
      return true;
    } catch (err) {
      const e = errorMessage(err);
      patch({ error: { source: 'edit', code: e.code, message: e.message, ...(e.likelyCause ? { likelyCause: e.likelyCause } : {}) } });
      return false;
    } finally {
      busyCalls--;
      if (cancelRequested) {
        cancelRequested = false;
        patch({ rebuildCancelled: true });
      }
      refreshBusy();
    }
  };

  const settled = async (): Promise<void> => {
    while (ctl.getState().busy) await new Promise<void>((resolve) => waiters.push(resolve));
  };

  /**
   * Runs one document edit as one undo step and reports the outcome as an OpResult. While a preview is up, the edit is
   * refused, and the message names what is open. `overSketch` lets a parameter change through over an open sketch: the
   * sketch's preview is dropped, the change is applied, and the sketch is sent again so its sizes follow the new value.
   */
  const op = async (label: string, change: (doc: ModelDocument) => ModelDocument, overSketch = false): Promise<OpResult> => {
    if (disposed) return { ok: false, code: 'DISPOSED', message: 'The model is closed.' };
    const open = ctl.getState().preview;
    if (open !== null && !(overSketch && open.label === SKETCH_PREVIEW_LABEL)) {
      const what = open.label === SKETCH_PREVIEW_LABEL ? 'sketch' : 'feature dialog';
      return { ok: false, code: 'PREVIEW_ACTIVE', message: `Finish or cancel the open ${what} first.` };
    }
    if (open !== null) controller.discardPreview();
    const ok = await call(() => store.apply(label, 'user', change));
    await settled();
    if (ok) return { ok: true };
    const e = ctl.getState().error;
    return { ok: false, code: e?.code ?? 'INTERNAL', message: e?.message ?? 'The change was refused.' };
  };

  const newParameterId = (): Id => `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const newImportFeatureId = (): Id => `imp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const newSketchImportId = (): Id => `imp2d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  /** Refusals that need no store: a disposed model, no file store, an empty file, or a file over the limit. */
  const importRefusal = (input: ImportInput): OpResult | null => {
    if (disposed) return { ok: false, code: 'DISPOSED', message: 'The model is closed.' };
    if (!blobStore) return { ok: false, code: 'UNAVAILABLE', message: 'Files cannot be kept in this browser, so they cannot be imported.' };
    if (input.bytes.byteLength === 0) return { ok: false, code: 'IMPORT_FAILED', message: `${input.fileName} is empty.` };
    if (input.bytes.byteLength > MAX_EXPORT_BLOB_BYTES) {
      const mb = (n: number) => (n / (1024 * 1024)).toFixed(1);
      return { ok: false, code: 'IMPORT_TOO_LARGE', message: `${input.fileName} is ${mb(input.bytes.byteLength)} MB. The limit is ${mb(MAX_EXPORT_BLOB_BYTES)} MB.` };
    }
    return null;
  };

  /** Stores the bytes and returns the source for the feature, or the refusal when the store cannot keep them. */
  const storeImport = async (input: ImportInput): Promise<ImportSource | OpResult> => {
    try {
      const sha256 = await blobStore!.store(input.bytes);
      return { fileName: input.fileName, format: input.format, units: input.units, sha256, bytes: input.bytes.byteLength, storage: 'blob' };
    } catch (err) {
      return { ok: false, code: 'STORE_FAILED', message: err instanceof Error ? err.message : 'The file could not be stored.' };
    }
  };

  /** Replaces the document with a stored project text. `allowedWhileHeld` is for the holder only. */
  const loadDocument = async (text: string, allowedWhileHeld: boolean): Promise<OpResult> => {
    if (disposed) return { ok: false, code: 'DISPOSED', message: 'The model is closed.' };
    await settled();
    const ok = await call(() => store.load(text), allowedWhileHeld);
    await settled();
    if (ok) return { ok: true };
    const e = ctl.getState().error;
    return { ok: false, code: e?.code ?? 'INTERNAL', message: e?.message ?? 'The project could not be shown.' };
  };

  const controller: ModellingController = {
    store: ctl,
    sketchDrag: sketchDragPortFor(solver, () => controller.getState().document),
    getState: () => ctl.getState(),

    async edit(label, change, origin = 'user') {
      if (disposed) return false;
      const ok = await call(() => store.apply(label, origin, change));
      await settled();
      return ok;
    },

    async preview(label, change) {
      if (disposed) return { status: 'refused', code: 'DISPOSED', message: 'The model is closed.' };
      if (holdReason !== null) return { status: 'refused', code: 'HELD', message: heldMessage(holdReason) };
      busyCalls++;
      refreshBusy();
      const generation = previewGeneration;
      try {
        const p = await store.preview(label, 'user', change);
        // Discarded while the kernel was still building it (a cancelled dialog): it must not appear afterwards.
        if (generation !== previewGeneration) {
          if (p) store.discard(p.id);
          return { status: 'superseded' };
        }
        if (p === null) {
          patch({ preview: null });
          previewBodies = null;
          refreshDisplay();
          return { status: 'unchanged' };
        }
        const error = firstError(p.run);
        const state: PreviewState = {
          id: p.id,
          label,
          status: p.run.current.status === 'ok' ? 'ok' : 'failed',
          document: p.document,
          features: Object.fromEntries(p.run.current.features),
          sketches: p.run.current.sketches,
          threads: p.run.current.threads,
          planes: p.run.current.planes,
          helices: p.run.current.helices,
          error,
        };
        patch({ preview: state });
        // A failing preview keeps the committed model on screen; a valid one shows its own bodies.
        previewBodies = p.run.current.status === 'ok' ? new Map(p.run.current.bodies) : committedBodies;
        refreshDisplay();
        return { status: 'shown', preview: state };
      } catch (err) {
        if (err instanceof EditError && err.code === 'PREVIEW_SUPERSEDED') return { status: 'superseded' };
        const e = errorMessage(err);
        return { status: 'refused', code: e.code, message: e.message };
      } finally {
        busyCalls--;
        refreshBusy();
      }
    },

    async commitPreview() {
      const state = ctl.getState();
      const active = store.pendingPreview;
      if (!state.preview || !active || active.id !== state.preview.id) return { ok: false, code: 'NO_PREVIEW', message: 'There is nothing to apply.' };
      committing = true;
      const ok = await call(() => store.commit(active.id));
      committing = false;
      patch({ preview: null });
      previewBodies = null;
      await settled();
      if (ok) return { ok: true };
      const e = ctl.getState().error;
      return { ok: false, code: e?.code ?? 'INTERNAL', message: e?.message ?? 'The change could not be applied.' };
    },

    discardPreview() {
      previewGeneration++;
      if (ctl.getState().preview === null && store.pendingPreview === null) return;
      if (store.pendingPreview) store.discard(store.pendingPreview.id);
      patch({ preview: null });
      previewBodies = null;
      refreshDisplay();
    },

    cancelRebuild() {
      if (!ctl.getState().busy) return;
      cancelRequested = true;
      if (store.pendingPreview) {
        store.discard(store.pendingPreview.id);
        patch({ preview: null });
        previewBodies = null;
      }
      // The committed run is superseded at its next kernel call, so it is not retried on the new worker. Then the
      // worker is stopped, which fails its request at once.
      store.cancelRun();
      // The restart reaches the client as a crash, synchronously, so the flag is set before the restart is asked for.
      crashFromCancel = true;
      setTimeout(() => {
        crashFromCancel = false;
      }, 2000);
      if (options.restartKernel?.('The rebuild was cancelled by the user.')) {
        kernelRestarts++;
        patch({ kernelRestarts });
      } else {
        crashFromCancel = false;
      }
    },

    async rebuild() {
      if (disposed) return { ok: false, code: 'DISPOSED', message: 'The model is closed.' };
      const ok = await call(() => store.rebuild());
      await settled();
      if (ok) return { ok: true };
      const e = ctl.getState().error;
      return { ok: false, code: e?.code ?? 'INTERNAL', message: e?.message ?? 'The model could not be rebuilt.' };
    },

    async setLengthParameter(name, text) {
      const parsed = parseLengthMm(text);
      if (!parsed.ok) {
        // Refused before any edit: the document is unchanged, and the message says what to type instead.
        patch({ error: { source: 'input', code: 'INVALID_LENGTH', message: parsed.message } });
        return false;
      }
      return controller.setParameter(name, `${formatMm(parsed.mm)} mm`);
    },

    async setParameter(name, expr) {
      return controller.edit(`Set ${name}`, (doc) => {
        const p = doc.parameters.find((x) => x.name === name);
        if (!p) throw new EditError('NO_SUCH_PARAMETER', `no parameter named ${name}`);
        return { ...doc, parameters: doc.parameters.map((x) => (x.id === p.id ? { ...x, expr } : x)) };
      });
    },

    async addParameter(name, kind, expr) {
      const id = newParameterId();
      return op(`Add ${name}`, (doc) => addParameter(doc, { id, name: name.trim(), kind, expr, scope: { kind: 'global' } }), true);
    },

    async renameParameter(paramId, name) {
      const p = store.document.parameters.find((x) => x.id === paramId);
      return op(`Rename ${p?.name ?? 'parameter'}`, (doc) => renameParameter(doc, paramId, name.trim()), true);
    },

    async setParameterExpression(paramId, expr) {
      const p = store.document.parameters.find((x) => x.id === paramId);
      return op(`Set ${p?.name ?? 'parameter'}`, (doc) => setParameterExpr(doc, paramId, expr), true);
    },

    async addVariant(name) {
      return op(`Add variant ${name.trim()}`, (doc) => addConfiguration(doc, name), true);
    },

    async setActiveVariant(configurationId) {
      return op('Switch variant', (doc) => setActiveConfiguration(doc, configurationId), true);
    },

    async setVariantOverride(paramId, expr) {
      const p = store.document.parameters.find((x) => x.id === paramId);
      return op(`Set ${p?.name ?? 'parameter'} in the variant`, (doc) => setConfigurationOverride(doc, doc.activeConfigurationId, paramId, expr), true);
    },

    async setParameterLimits(paramId, limits) {
      const p = store.document.parameters.find((x) => x.id === paramId);
      return op(`Set limits of ${p?.name ?? 'parameter'}`, (doc) => setParameterLimits(doc, paramId, limits), true);
    },

    async deleteParameter(paramId) {
      const doc = store.document;
      const p = doc.parameters.find((x) => x.id === paramId);
      if (!p) return { ok: false, code: 'NO_SUCH_PARAMETER', message: 'That parameter no longer exists.' };
      const u = parameterUsage(doc, paramId);
      const users = [
        ...u.readBy.map((id) => doc.parameters.find((x) => x.id === id)?.name ?? 'a parameter'),
        ...u.featuresUsing.map((id) => doc.features.find((x) => x.id === id)?.name ?? 'a feature'),
        ...u.configurationsOverriding.map((id) => `configuration ${id}`),
      ];
      if (users.length > 0) {
        return { ok: false, code: 'PARAMETER_IN_USE', message: `${p.name} is used by ${[...new Set(users)].join(', ')}. Remove those uses first.` };
      }
      return op(`Delete ${p.name}`, (d) => deleteParameter(d, paramId), true);
    },

    async deletePart(bodyIds) {
      const doc = store.document;
      const taken = new Set(doc.features.map((f) => f.name));
      let n = 1;
      while (taken.has(`Delete part ${n}`)) n++;
      const id = `deleteBody_${Math.random().toString(36).slice(2, 8)}`;
      return op('Delete part', (d) => addFeature(d, { id, name: `Delete part ${n}`, kind: 'deleteBody', suppressed: false, bodies: [...bodyIds] }));
    },

    async renameFeature(featureId, name) {
      return op('Rename feature', (doc) => renameFeature(doc, featureId, name));
    },

    async addImport(input, index) {
      const refused = importRefusal(input);
      if (refused) return refused;
      const stored = await storeImport(input);
      if (!('sha256' in stored)) return stored;
      const feature = newImportFeature(newImportFeatureId(), stored);
      return op(`Import ${input.fileName}`, (doc) => addImportFeature(doc, feature, index));
    },

    async replaceImport(featureId, input) {
      const refused = importRefusal(input);
      if (refused) return refused;
      const stored = await storeImport(input);
      if (!('sha256' in stored)) return stored;
      return op(`Replace ${input.fileName}`, (doc) => replaceImportFile(doc, featureId, stored));
    },

    async importSketch(input, plane = IMPORT_PLANE, index) {
      if (disposed) return { ok: false, code: 'DISPOSED', message: 'The model is closed.' };
      if (!blobStore) return { ok: false, code: 'UNAVAILABLE', message: 'Files cannot be kept in this browser, so they cannot be imported.' };
      const read = parseSketchFile(input.fileName, input.bytes);
      if (!read.ok) return { ok: false, code: read.code === 'TOO_LARGE' ? 'IMPORT_TOO_LARGE' : 'IMPORT_FAILED', message: read.message };
      let sha256: string;
      try {
        sha256 = await blobStore.store(input.bytes);
      } catch (err) {
        return { ok: false, code: 'STORE_FAILED', message: err instanceof Error ? err.message : 'The file could not be stored.' };
      }
      const feature = sketchFeatureFromImport(newSketchImportId(), read.parsed, { sha256, bytes: input.bytes.byteLength }, plane);
      const r = await op(`Import ${read.parsed.fileName}`, (doc) => addFeature(doc, feature, index));
      return r.ok ? { ok: true, report: reportOf(read.parsed) } : r;
    },

    async changeSketchPlane(sketchId, plane) {
      return op('Change sketch plane', (doc) => setSketchPlane(doc, sketchId, plane));
    },

    async setSuppressed(featureId, suppressed) {
      return op(suppressed ? 'Suppress feature' : 'Unsuppress feature', (doc) => setSuppressed(doc, featureId, suppressed));
    },

    async deleteFeature(featureId, cascade) {
      const name = store.document.features.find((f) => f.id === featureId)?.name ?? 'feature';
      const result = deleteFeature(store.document, featureId, { cascade });
      if (result.removed.length === 0 && result.dependents.length > 0) {
        return { ok: false, code: 'HAS_DEPENDENTS', message: `${name} is used by ${result.dependents.length} other feature(s). Delete those too, or remove the references first.` };
      }
      return op(`Delete ${name}`, (doc) => deleteFeature(doc, featureId, { cascade }).document);
    },

    async moveFeature(featureId, toIndex) {
      return op('Move feature', (doc) => moveFeature(doc, featureId, toIndex));
    },

    async setRollback(featureId) {
      return op(featureId === null ? 'Roll forward to the end' : 'Roll back', (doc) => setRollback(doc, featureId));
    },

    async loadSample() {
      if (store.document.features.length > 0) {
        patch({ error: { source: 'edit', code: 'NOT_EMPTY', message: 'The sample part loads into an empty document.' } });
        return false;
      }
      return controller.edit('Sample part', (doc) => blockWithHolePart(doc));
    },

    programSource() {
      return store.source;
    },

    async applyProgram(source, label, origin) {
      if (disposed) return { ok: false, code: 'DISPOSED', message: 'The model is closed.' };
      if (ctl.getState().preview !== null) return { ok: false, code: 'PREVIEW_ACTIVE', message: 'Finish or cancel the open sketch or feature dialog first.' };
      let refused: ProgramError | null = null;
      const ok = await call(async () => {
        try {
          await store.setSource(label, origin, source);
        } catch (err) {
          if (!(err instanceof ProgramError)) throw err;
          refused = err;
        }
      });
      await settled();
      const errors = refused as ProgramError | null;
      if (errors) return { ok: false, code: 'PROGRAM', message: errors.message, diagnostics: errors.diagnostics };
      if (ok) return { ok: true };
      const e = ctl.getState().error;
      return { ok: false, code: e?.code ?? 'INTERNAL', message: e?.message ?? 'The change was refused.' };
    },

    async undo() {
      if (disposed || !store.canUndo || ctl.getState().preview !== null) return false;
      const ok = await call(() => store.undo());
      await settled();
      return ok;
    },

    async redo() {
      if (disposed || !store.canRedo || ctl.getState().preview !== null) return false;
      const ok = await call(() => store.redo());
      await settled();
      return ok;
    },

    async hold(reason) {
      if (holdReason !== null) throw new Error(`the model is already held (${holdReason})`);
      holdReason = reason;
      // Edits that already started finish first; no new change can start after this point.
      await settled();
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        if (holdReason === reason) holdReason = null;
      };
      return { release, load: (text: string) => loadDocument(text, true) };
    },

    deferChanges(until) {
      const pending: Promise<void> = until.then(() => {
        if (deferred === pending) deferred = null;
      });
      deferred = pending;
    },

    async loadProject(text) {
      if (holdReason !== null) return { ok: false, code: 'HELD', message: heldMessage(holdReason) };
      return loadDocument(text, false);
    },

    documentSource(): ModellingDocumentSource {
      return {
        get revision() {
          return store.revision;
        },
        serialize: (savedAt) => store.serialize(savedAt),
        subscribe: (listener) =>
          store.subscribe((event) => {
            if (event.type === 'document') listener();
          }),
      };
    },

    topoRef(bodyId, kind, index) {
      const state = wanted.get(bodyId);
      return state ? topoRefTo(state.tracked, kind, index) : undefined;
    },

    sketchOnFace(bodyId, faceIndex) {
      const state = wanted.get(bodyId);
      if (!state) return { ok: false, code: 'NOT_IN_BODY', reason: FACE_MESSAGES.notInBody };
      return sketchOnFace({ bodyId, tracked: state.tracked }, faceIndex);
    },

    faceSketchFrame(plane) {
      const state = wanted.get(plane.target);
      if (!state) return { ok: false, code: 'FACE_LOST', message: FACE_MESSAGES.lost };
      return resolveFaceForSketch(plane.face, state.tracked, plane.xAxis);
    },

    builtModel(): BuiltModel {
      const state = ctl.getState();
      const names = new Map(store.document.features.map((f) => [f.id, f.name] as const));
      const bodies: BuiltBody[] = [...committedBodies].map(([bodyId, b]) => ({
        bodyId,
        name: names.get(bodyId) ?? bodyId,
        token: b.token,
        sessionId: b.sessionId,
        bounds: b.bounds,
      }));
      const err = state.error;
      const failure =
        state.status === 'failed'
          ? {
              featureId: err?.featureId ?? null,
              featureName: err?.featureId ? (names.get(err.featureId) ?? null) : null,
              message: err?.message ?? 'a feature failed',
              ...(err?.likelyCause ? { likelyCause: err.likelyCause } : {}),
            }
          : null;
      return { status: state.status, failure, bodies, kernel: options.kernel, busy: state.busy };
    },

    async beginInput(featureId) {
      if (disposed) return { ok: false, message: 'The model is closed.' };
      if (store.pendingPreview) {
        store.discard(store.pendingPreview.id);
        previewBodies = null;
        patch({ preview: null });
      }
      if (featureId === null) {
        inputBodies = new Map(committedBodies);
      } else {
        const idx = store.document.features.findIndex((f) => f.id === featureId);
        if (idx < 0) return { ok: false, message: 'This feature no longer exists.' };
        busyCalls++;
        refreshBusy();
        try {
          // The model with this feature and the ones after it removed. Its bodies are the input of the feature.
          const p = await store.preview('Show input', 'user', (doc) => ({ ...doc, features: doc.features.slice(0, idx) }));
          if (p === null) {
            inputBodies = new Map(committedBodies);
          } else {
            store.discard(p.id);
            if (p.run.current.status !== 'ok') {
              return { ok: false, message: 'Features before this one do not build, so the body it works on cannot be shown.' };
            }
            inputBodies = new Map(p.run.current.bodies);
          }
        } catch (err) {
          return { ok: false, message: errorMessage(err).message };
        } finally {
          busyCalls--;
          refreshBusy();
        }
      }
      resultShown = false;
      refreshDisplay();
      return { ok: true };
    },

    endInput() {
      inputBodies = null;
      resultShown = true;
      refreshDisplay();
    },

    inputBodyIds() {
      return inputBodies ? [...inputBodies.keys()] : [];
    },

    setResultShown(shown) {
      resultShown = shown;
      refreshDisplay();
    },

    inputTopoRef(bodyId, kind, key) {
      const state = inputBodies?.get(bodyId);
      const index = state?.tracked.items.find((i) => i.kind === kind && i.key === key)?.index;
      return state && index !== undefined ? topoRefTo(state.tracked, kind, index) : undefined;
    },

    inputEdgeRef(bodyId, index) {
      const state = inputBodies?.get(bodyId);
      return state ? topoRefTo(state.tracked, 'edge', index) : undefined;
    },

    inputPicksFor(kind, refs) {
      const out: TopoPick[] = [];
      if (!inputBodies) return out;
      for (const ref of refs) {
        for (const [bodyId, state] of inputBodies) {
          const item = state.tracked.items.find((i) => i.kind === kind && i.key === ref.key);
          if (item) {
            out.push({ kind, bodyId, index: item.index, key: item.key });
            break;
          }
        }
      }
      return out;
    },

    settled,

    reportKernelCrash() {
      if (crashFromCancel) {
        crashFromCancel = false;
        return;
      }
      kernelRestarts++;
      patch({ kernelRestarts });
    },

    async dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      unsubscribeImport?.();
      for (const id of [...shown.keys()]) removeBody(id);
      wanted = new Map();
      committedBodies = new Map();
      await store.dispose();
      await kernel.dispose();
      refreshBusy();
    },
  };
  // Changes wait for a deferral (deferChanges). Each wrapped method keeps its own behaviour once nothing is deferred.
  const CHANGES = [
    'edit',
    'preview',
    'commitPreview',
    'rebuild',
    'setLengthParameter',
    'setParameter',
    'addParameter',
    'renameParameter',
    'setParameterExpression',
    'setParameterLimits',
    'addVariant',
    'setActiveVariant',
    'setVariantOverride',
    'deleteParameter',
    'renameFeature',
    'changeSketchPlane',
    'setSuppressed',
    'deleteFeature',
    'moveFeature',
    'setRollback',
    'loadSample',
    'undo',
    'redo',
    'beginInput',
    'addImport',
    'importSketch',
  ] as const;
  const fields = controller as unknown as Record<(typeof CHANGES)[number], (...args: unknown[]) => Promise<unknown>>;
  for (const name of CHANGES) {
    const run = fields[name].bind(controller);
    fields[name] = (...args: unknown[]) => (deferred === null ? run(...args) : waitDeferred().then(() => run(...args)));
  }

  return controller;
}

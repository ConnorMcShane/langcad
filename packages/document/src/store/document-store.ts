// DocumentStore: the only entry point the UI and the AI assistant use to change or read a model.
//
//   transact(label, origin, recipe)  immer recipe, one undo step
//   apply(label, origin, edit)       pure command from edit/commands, written back as minimal patches
//   preview(label, origin, edit)     computes the next document and a dry-run regeneration; nothing commits
//   commit(previewId) / discard(previewId)
//   undo() / redo() / load(text) / serialize(savedAt)
//   subscribe(listener)              document, result and preview events
//
// Revision: a monotonic counter that rises on every document change (edit, undo, redo, commit and
// load). Autosave and the UI compare revisions, never document contents.
//
// Supersession: every change starts a regeneration with a new generation. Older committed runs
// stop at their next kernel call. Previews have their own generation, so a committed change
// supersedes a preview, and a preview never supersedes a committed run.

import type { Draft } from 'immer';
import { EditError } from '../core/diagnostics';
import type { GeometryKernel } from '../contracts/kernel';
import type { SketchSolver } from '../contracts/solver';
import { Regenerator, type RegenResult, type RegenRun } from '../regen';
import { parseProject, serializeProject } from '../persistence/envelope';
import { canonicalJson } from '../core/canonical';
import type { ModelDocument, SketchFeature } from '../schema/types';
import { DocumentHistory, type Preview as HistoryPreview, type Transaction, type TransactionOrigin } from './history';

/** Solved positions and radii closer than this to the stored values are not written (solver round-off). */
const SOLVED_EPSILON = 1e-9;

/**
 * Writes the solved point positions and circle radii of every sketch in the run into its entities. Only the coordinates
 * change: no entity, constraint or id is added or removed. A sketch whose solution already matches is returned as it is.
 */
export function writeSolvedSketches(doc: ModelDocument, result: RegenResult): ModelDocument {
  let touched = false;
  const features = doc.features.map((f) => {
    if (f.kind !== 'sketch') return f;
    const out = result.sketches.get(f.id);
    if (!out) return f;
    let changed = false;
    const entities = f.entities.map((e) => {
      if (e.kind === 'point') {
        const p = out.points[e.id];
        if (p && (Math.abs(p.x - e.x) > SOLVED_EPSILON || Math.abs(p.y - e.y) > SOLVED_EPSILON)) {
          changed = true;
          return { ...e, x: p.x, y: p.y };
        }
      }
      if (e.kind === 'circle') {
        const r = out.radii?.[e.id];
        if (r !== undefined && Math.abs(r - e.radius) > SOLVED_EPSILON) {
          changed = true;
          return { ...e, radius: r };
        }
      }
      return e;
    });
    if (!changed) return f;
    touched = true;
    return { ...f, entities };
  });
  return touched ? { ...doc, features } : doc;
}

/** How many times an edit is solved again when a change lands during its solve, before it is refused. */
const MAX_APPLY_ATTEMPTS = 5;

/** A size written as a plain number with an optional unit. Anything else (a name, a formula) is a named size. */
const PLAIN_SIZE = /^\s*[-+]?\d+(\.\d+)?([eE][-+]?\d+)?\s*(mm|cm|m|in|deg)?\s*$/;

/** Whether a sketch has a size written as a name or a formula, so a change to a parameter can move it. */
function hasNamedSize(f: SketchFeature): boolean {
  return [...JSON.stringify(f.constraints).matchAll(/"expr":"((?:[^"\\]|\\.)*)"/g)].some((m) => !PLAIN_SIZE.test(m[1]!));
}

/**
 * Whether an edit can move a sketch: an existing sketch that changed, or any sketch when the parameters changed, and a new
 * sketch that has a named size. Only those need their solution stored with the edit.
 */
function needsWriteBack(current: ModelDocument, next: ModelDocument): boolean {
  const before = new Map(current.features.map((f) => [f.id, f] as const));
  const paramsChanged = next.parameters !== current.parameters;
  return next.features.some((f) => {
    if (f.kind !== 'sketch') return false;
    const old = before.get(f.id);
    if (old) return paramsChanged || old !== f;
    return hasNamedSize(f);
  });
}

export interface DocumentPreview {
  readonly id: string;
  /** The store revision the preview was computed from. Commit refuses it once the revision moves. */
  readonly baseRevision: number;
  readonly transaction: Transaction;
  readonly document: ModelDocument;
  readonly run: RegenRun;
}

export type ChangeReason = 'edit' | 'undo' | 'redo' | 'commit' | 'load' | 'rebuild';

export type StoreEvent =
  | { readonly type: 'document'; readonly revision: number; readonly reason: ChangeReason }
  | { readonly type: 'result'; readonly revision: number; readonly run: RegenRun }
  | { readonly type: 'preview'; readonly preview: DocumentPreview | null };

export interface DocumentStoreOptions {
  readonly kernel: GeometryKernel;
  readonly solver: SketchSolver;
  readonly document: ModelDocument;
  readonly historyLimit?: number;
  readonly cacheLimit?: number;
}

type Listener = (event: StoreEvent) => void;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Writes `next` into an immer draft, changing only the parts that differ, so the patches are
 * minimal. Objects are compared key by key, arrays index by index when the length matches.
 */
export function syncInto(draft: object, next: object): void {
  const d = draft as Record<string, unknown>;
  const n = next as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!(k in n)) delete d[k];
  for (const k of Object.keys(n)) {
    const nv = n[k];
    const dv = d[k];
    if (isPlainObject(dv) && isPlainObject(nv)) {
      syncInto(dv, nv);
    } else if (Array.isArray(dv) && Array.isArray(nv) && dv.length === nv.length) {
      nv.forEach((item, i) => {
        const cur = dv[i];
        if (isPlainObject(cur) && isPlainObject(item)) syncInto(cur, item);
        else if (canonicalJson(cur) !== canonicalJson(item)) dv[i] = item;
      });
    } else if (canonicalJson(dv) !== canonicalJson(nv)) {
      d[k] = nv;
    }
  }
}

export class DocumentStore {
  private history: DocumentHistory<ModelDocument>;
  private readonly regen: Regenerator;
  private readonly historyLimit: number | undefined;
  private readonly listeners = new Set<Listener>();
  private rev = 0;
  private docGen = 0;
  private previewGen = 0;
  private previewCounter = 0;
  private activePreview: DocumentPreview | null = null;
  private pendingHistory: HistoryPreview<ModelDocument> | null = null;
  private lastRun: RegenRun | null = null;
  private latestCommitted: Promise<RegenRun> | null = null;
  private disposed = false;

  constructor(options: DocumentStoreOptions) {
    this.history = new DocumentHistory(options.document, options.historyLimit);
    this.historyLimit = options.historyLimit;
    this.regen = new Regenerator({ kernel: options.kernel, solver: options.solver, cacheLimit: options.cacheLimit });
  }

  // ---------- reads ----------

  get document(): ModelDocument {
    return this.history.doc;
  }

  /** Monotonic. Rises on every document change. */
  get revision(): number {
    return this.rev;
  }

  /** The last committed regeneration, or null before the first one finishes. */
  get result(): RegenRun | null {
    return this.lastRun;
  }

  get canUndo(): boolean {
    return this.history.canUndo;
  }

  get canRedo(): boolean {
    return this.history.canRedo;
  }

  get pendingPreview(): DocumentPreview | null {
    return this.activePreview;
  }

  /** Labels of the undo stack, oldest first. */
  undoLabels(): readonly string[] {
    return this.history.history();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ---------- writes ----------

  /** Applies an immer recipe as one undo step. Resolves with the regeneration, or null for no change. */
  async transact(label: string, origin: TransactionOrigin, recipe: (draft: Draft<ModelDocument>) => void): Promise<RegenRun | null> {
    this.assertLive();
    const t = this.history.transact(label, origin, recipe);
    if (!t) return null;
    this.clearPreview();
    return this.changed('edit');
  }

  /**
   * Applies a pure edit (see edit/commands) as one undo step, written back as minimal patches. An edit that can move a sketch
   * (a changed sketch, or a parameter it reads) has its solved positions written into the sketch in the same step, so the
   * document stores the shape it shows. Without that, a reload would solve from the stale positions.
   *
   * The edit is computed from the document as it is when it is solved. A change that lands during the solve (another edit,
   * or an undo) makes this edit start again from that document, so the edits keep their order and each is one undo step.
   */
  async apply(label: string, origin: TransactionOrigin, edit: (doc: ModelDocument) => ModelDocument): Promise<RegenRun | null> {
    this.assertLive();
    for (let attempt = 0; ; attempt++) {
      const rev = this.revision;
      const next = edit(this.history.doc);
      const solved = await this.withSolvedSketches(next);
      if (this.revision === rev) return this.transact(label, origin, (draft) => syncInto(draft, solved));
      if (attempt + 1 >= MAX_APPLY_ATTEMPTS) throw new EditError('EDIT_BUSY', 'the document changed while this edit was being solved; try the edit again');
    }
  }

  /**
   * The document with each sketch's solved points and radii written into its entities, for the sketches an edit can move:
   * a sketch that exists and changed (or the parameters changed), and a new sketch with a named size. A new sketch with only
   * plain numbers is already where its size puts it, so it commits at once with no solve ahead of the commit.
   */
  private async withSolvedSketches(next: ModelDocument): Promise<ModelDocument> {
    if (!needsWriteBack(this.history.doc, next)) return next;
    const run = await this.regen.regenerate(next, { generation: 0, dryRun: true, sketchesOnly: true, isCurrent: () => true });
    return writeSolvedSketches(next, run.current);
  }

  /**
   * Computes a proposed change and a dry-run regeneration of it. Nothing is committed and the
   * viewport does not move. Returns null when the change would do nothing. A new preview replaces
   * the active one.
   */
  async preview(label: string, origin: TransactionOrigin, edit: (doc: ModelDocument) => ModelDocument): Promise<DocumentPreview | null> {
    this.assertLive();
    const next = edit(this.history.doc);
    return this.previewRecipe(label, origin, (draft) => syncInto(draft, next));
  }

  private async previewRecipe(label: string, origin: TransactionOrigin, recipe: (draft: Draft<ModelDocument>) => void): Promise<DocumentPreview | null> {
    const hp = this.history.preview(label, origin, recipe);
    this.clearPreview();
    if (!hp) return null;
    const gen = ++this.previewGen;
    const run = await this.regen.regenerate(hp.next, {
      generation: gen,
      dryRun: true,
      isCurrent: () => gen === this.previewGen,
    });
    if (run.current.status === 'superseded') throw new EditError('PREVIEW_SUPERSEDED', 'the document changed while the preview was computed');
    const preview: DocumentPreview = {
      id: `preview-${++this.previewCounter}`,
      baseRevision: this.rev,
      transaction: hp.transaction,
      document: hp.next,
      run,
    };
    this.activePreview = preview;
    this.pendingHistory = hp;
    this.emit({ type: 'preview', preview });
    return preview;
  }

  /** Commits the active preview as one undo step. Refuses it when the document has changed since. */
  async commit(previewId: string): Promise<RegenRun> {
    this.assertLive();
    const p = this.activePreview;
    const hp = this.pendingHistory;
    if (!p || !hp || p.id !== previewId) throw new EditError('NO_SUCH_PREVIEW', `no active preview ${previewId}`);
    if (p.baseRevision !== this.rev) throw new EditError('STALE_PREVIEW', 'the document changed after this preview was made');
    this.history.commit(hp);
    this.clearPreview();
    return this.changed('commit');
  }

  discard(previewId: string): void {
    if (this.activePreview?.id === previewId) this.clearPreview();
  }

  async undo(): Promise<RegenRun | null> {
    this.assertLive();
    if (!this.history.undo()) return null;
    this.clearPreview();
    return this.changed('undo');
  }

  async redo(): Promise<RegenRun | null> {
    this.assertLive();
    if (!this.history.redo()) return null;
    this.clearPreview();
    return this.changed('redo');
  }

  /**
   * Regenerates the current document without changing it: no undo step, and the revision does not move.
   * Used after a cancelled rebuild, when the user asks for the model to be built again.
   */
  async rebuild(): Promise<RegenRun> {
    this.assertLive();
    this.clearPreview();
    const gen = ++this.docGen;
    const doc = this.history.doc;
    const job = this.regen.regenerate(doc, { generation: gen, isCurrent: () => gen === this.docGen });
    this.latestCommitted = job;
    const run = await job;
    if (run.current.status === 'superseded') return this.latestCommitted!;
    this.lastRun = run;
    this.emit({ type: 'result', revision: this.rev, run });
    return run;
  }

  /**
   * Stops the committed regeneration in progress: it is superseded at its next kernel call, so it changes nothing
   * and is not retried. The document keeps its last edit. The caller decides what to show.
   */
  cancelRun(): void {
    this.docGen++;
  }

  /** Replaces the document with a saved one. Clears the undo history. */
  async load(text: string): Promise<RegenRun> {
    this.assertLive();
    const { document } = parseProject(text);
    this.history = new DocumentHistory(document, this.historyLimit);
    this.clearPreview();
    return this.changed('load');
  }

  serialize(savedAt: string): string {
    return serializeProject(this.history.doc, savedAt);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.clearPreview();
    this.listeners.clear();
    await this.regen.dispose();
  }

  // ---------- internals ----------

  private assertLive(): void {
    if (this.disposed) throw new EditError('DISPOSED', 'the store has been disposed');
  }

  private clearPreview(): void {
    this.previewGen++;
    if (this.activePreview !== null) {
      this.activePreview = null;
      this.pendingHistory = null;
      this.emit({ type: 'preview', preview: null });
    }
    this.pendingHistory = null;
  }

  private async changed(reason: ChangeReason): Promise<RegenRun> {
    this.rev++;
    this.docGen++;
    this.previewGen++;
    const gen = this.docGen;
    const revision = this.rev;
    const doc = this.history.doc;
    this.emit({ type: 'document', revision, reason });
    const job = this.regen.regenerate(doc, { generation: gen, isCurrent: () => gen === this.docGen });
    this.latestCommitted = job;
    const run = await job;
    if (run.current.status === 'superseded') {
      return this.latestCommitted!;
    }
    this.lastRun = run;
    this.emit({ type: 'result', revision, run });
    return run;
  }

  private emit(event: StoreEvent): void {
    for (const l of [...this.listeners]) l(event);
  }
}

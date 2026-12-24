// DocumentStore: the only entry point the UI and the AI assistant use to change or read a model.
//
//   transact(label, origin, recipe)  immer recipe, one undo step
//   apply(label, origin, edit)       pure command from edit/commands, written back as minimal patches
//   preview(label, origin, edit)     computes the next document and a dry-run regeneration; nothing commits
//   commit(previewId) / discard(previewId)
//   source / setSource(...)          the model as program text (ADR-019), and replacing it with an edited text
//   undo() / redo() / load(text) / serialize(savedAt)
//   subscribe(listener)              document, result and preview events
//
// Revision: a monotonic counter that rises on every document change (edit, undo, redo, commit and
// load). Autosave and the UI compare revisions, never document contents.
//
// Supersession: every change starts a regeneration with a new generation. Older committed runs
// stop at their next kernel call. Previews have their own generation, so a committed change
// supersedes a preview, and a preview never supersedes a committed run.

import { produce, type Draft } from 'immer';
import { EditError } from '../core/diagnostics';
import type { BlobSource, GeometryKernel } from '../contracts/kernel';
import type { SketchSolver } from '../contracts/solver';
import { Regenerator, type RegenResult, type RegenRun } from '../regen';
import { parseProject, serializeProject } from '../persistence/envelope';
import { canonicalJson } from '../core/canonical';
import type { ModelDocument } from '../schema/types';
import { compileProgram, type Compiled } from '../lang/compile';
import { differences, follow, reconcile, sameFeature } from '../lang/reconcile';
import type { Diag } from '../lang/syntax';
import { DocumentHistory, type Preview as HistoryPreview, type Transaction, type TransactionOrigin } from './history';

/**
 * Solved positions and radii closer than this to the stored values are not written. The solver's round-off is about 1e-8 mm;
 * a move under 1e-6 mm is not visible, and storing it would bump the revision of an edit that moved nothing.
 */
const SOLVED_EPSILON = 1e-6;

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

/**
 * A thread needs the diameter of the face it is on before it can offer sizes. A program names the face and states no measured
 * values, so they are read from the body that was built. Not a change of the model.
 */
function measureThreadFaces(doc: ModelDocument, result: RegenResult): ModelDocument {
  let touched = false;
  const features = doc.features.map((f) => {
    if (f.kind !== 'thread' || f.subject.kind !== 'face' || f.subject.face.fingerprint.geom !== 'unknown') return f;
    const { face } = f.subject;
    const found = result.bodies.get(f.target)?.tracked.items.find((i) => i.kind === 'face' && i.key === face.key);
    if (!found) return f;
    touched = true;
    return { ...f, subject: { ...f.subject, face: { ...face, fingerprint: found.fingerprint } } };
  });
  return touched ? { ...doc, features } : doc;
}

/** The compiled program with what the open model already knows: parameter ids, solved places and measured faces of steps that did not change. */
function carryOver(next: ModelDocument, now: ModelDocument): ModelDocument {
  const idOf = new Map(now.parameters.map((p) => [p.name, p.id]));
  const taken = new Set(now.parameters.map((p) => p.id));
  const ids = new Map(next.parameters.map((p) => [p.id, idOf.get(p.name) ?? (taken.has(p.id) ? `${p.id}-${now.parameters.length + 1}` : p.id)]));
  const kept = new Map(now.features.map((f) => [f.id, f]));
  return {
    ...next,
    parameters: next.parameters.map((p) => ({ ...p, id: ids.get(p.id)! })),
    features: next.features.map((f) => {
      const old = kept.get(f.id);
      return old && sameFeature(old, f) ? old : f;
    }),
    configurations: next.configurations.map((c) => ({ ...c, parameterOverrides: Object.fromEntries(Object.entries(c.parameterOverrides).map(([k, v]) => [ids.get(k) ?? k, v])) })),
  };
}

/** A program with errors was not taken into the model. `diagnostics` says what is wrong and where. */
export class ProgramError extends Error {
  constructor(readonly diagnostics: readonly Diag[]) {
    super(diagnostics.find((d) => d.severity === 'error')?.message ?? 'the program has errors');
    this.name = 'ProgramError';
  }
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
  /** The program the document was compiled from, so its comments and form are kept. */
  readonly source?: string;
  readonly historyLimit?: number;
  readonly cacheLimit?: number;
  /** Reads the bytes of an imported file by hash (P7-04). Without it an import feature is an error in words. */
  readonly blobs?: BlobSource;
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
  /**
   * The last complete regeneration and the document it solved. Its solved positions are written into the document once no
   * preview is open or being computed (see adoptIfIdle): so the document holds the shape its sizes give, in every order of
   * edits, undo, redo, preview, save and load.
   */
  private solvedFor: { doc: ModelDocument; run: RegenRun } | null = null;
  /** Previews being computed. A write-back waits while one is, so the preview's base does not move under it. */
  private previewBusy = 0;
  private pendingHistory: HistoryPreview<ModelDocument> | null = null;
  private lastRun: RegenRun | null = null;
  /** The last text written for the model, and the document it says. `source` writes the next one from it. */
  private text: { readonly source: string; readonly doc: ModelDocument | null } | null = null;
  /** The text before and after each step, so undo and redo bring back what was written, comments included. */
  private readonly texts = new WeakMap<Transaction, { before: string | null; after: string | null }>();
  /** The text of a preview, when the text was needed to know what follows from the edit. */
  private readonly previewTexts = new WeakMap<DocumentPreview, string>();
  private latestCommitted: Promise<RegenRun> | null = null;
  private disposed = false;

  constructor(options: DocumentStoreOptions) {
    this.history = new DocumentHistory(options.document, options.historyLimit);
    this.historyLimit = options.historyLimit;
    if (options.source !== undefined) this.text = { source: options.source, doc: null };
    this.regen = new Regenerator({ kernel: options.kernel, solver: options.solver, cacheLimit: options.cacheLimit, ...(options.blobs ? { blobs: options.blobs } : {}) });
  }

  // ---------- reads ----------

  get document(): ModelDocument {
    return this.history.doc;
  }

  /**
   * The model as program text (ADR-019): what is saved, what the code pane shows and what the assistant reads. An edit made in the
   * app is written into it when it is next read, and only the statements that changed are.
   */
  get source(): string {
    const doc = this.history.doc;
    if (this.text?.doc === doc) return this.text.source;
    const source = reconcile(this.text?.source ?? null, doc);
    this.text = { source, doc };
    return source;
  }

  /** `source`, or null for a model that cannot be written as text. An edit must never fail because of its text. */
  private readableSource(): string | null {
    try {
      return this.source;
    } catch {
      return null;
    }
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
    return this.apply(label, origin, (doc) => produce(doc, (draft) => void recipe(draft)));
  }

  /** An edit with all that follows from it, and the text that says it when the text was needed to know. */
  private withFollowers(before: string | null, edited: ModelDocument): { readonly doc: ModelDocument; readonly source?: string } {
    if (before === null || edited === this.history.doc) return { doc: edited };
    try {
      const more = follow(before, edited);
      return more ? { doc: carryOver(more.document, edited), source: more.source } : { doc: edited };
    } catch {
      // An edit must never fail because of its text.
      return { doc: edited };
    }
  }

  /**
   * Replaces the model with an edited program, as one undo step. A program with errors is refused with ProgramError and changes
   * nothing. Steps that are the same stay the same objects, so only what changed is built again.
   */
  async setSource(label: string, origin: TransactionOrigin, source: string): Promise<RegenRun | null> {
    this.assertLive();
    if (source === this.readableSource()) return null;
    const compiled = compileProgram(source, { id: this.history.doc.id });
    if (!compiled.ok) throw new ProgramError(compiled.diagnostics);
    const before = this.readableSource();
    const next = carryOver(compiled.document, this.history.doc);
    const d = differences(compiled, this.history.doc);
    const same = !d.other && d.params.size === 0 && d.features.size === 0;
    // Joints and the like are only in the text. A change of them changes what is shown, so it is a step too.
    const lines = (text: string, c: Compiled): string => c.names.map((s) => text.slice(s.span.start, s.span.end)).join('\n');
    const said = same && before !== null && lines(source, compiled) !== lines(before, compileProgram(before, { id: this.history.doc.id }));
    const t = said ? this.history.mark(label, origin) : same ? null : this.history.transact(label, origin, (draft) => syncInto(draft, next));
    this.text = { source, doc: null };
    if (t) {
      this.texts.set(t, { before, after: source });
      this.clearPreview();
      return this.changed('edit');
    }
    // Only comments or layout changed. The model is the same, so there is nothing to build or undo, but there is to save.
    this.rev++;
    this.emit({ type: 'document', revision: this.rev, reason: 'edit' });
    return null;
  }

  /**
   * Applies a pure edit (see edit/commands) as one undo step, written back as minimal patches. The edit is committed and
   * journaled at once; the sketches it can move are then solved, and their solved positions are adopted into the document
   * when the solve ends (no step, no revision). A tab closed during the solve keeps the edit.
   */
  async apply(label: string, origin: TransactionOrigin, edit: (doc: ModelDocument) => ModelDocument): Promise<RegenRun | null> {
    this.assertLive();
    const before = this.readableSource();
    const next = this.withFollowers(before, edit(this.history.doc));
    const t = this.history.transact(label, origin, (draft) => syncInto(draft, next.doc));
    if (!t) return null;
    if (next.source !== undefined) this.text = { source: next.source, doc: null };
    this.texts.set(t, { before, after: null });
    this.clearPreview();
    return this.changed('edit');
  }

  /**
   * Writes the solved positions of the last complete run into the document, silently: no undo step, no revision, no event, so
   * nothing is marked unsaved. Only when that run solved the document as it is now, and not while a preview is open or being
   * computed (a preview's base must not move under its commit). Otherwise it waits: clearPreview calls this again.
   */
  private adoptIfIdle(): void {
    const s = this.solvedFor;
    if (!s || this.activePreview !== null || this.previewBusy > 0) return;
    if (s.doc !== this.history.doc) return;
    const solved = measureThreadFaces(writeSolvedSketches(s.doc, s.run.current), s.run.current);
    if (solved === s.doc) return;
    this.history.replaceCurrent(solved);
    this.solvedFor = { doc: solved, run: s.run };
  }

  /**
   * Computes a proposed change and a dry-run regeneration of it. Nothing is committed and the
   * viewport does not move. Returns null when the change would do nothing. A new preview replaces
   * the active one.
   */
  async preview(label: string, origin: TransactionOrigin, edit: (doc: ModelDocument) => ModelDocument): Promise<DocumentPreview | null> {
    this.assertLive();
    // Clears the old preview first: that may adopt solved positions, so the edit is computed from the document it will base on.
    this.clearPreview();
    const next = this.withFollowers(this.readableSource(), edit(this.history.doc));
    const p = await this.previewRecipe(label, origin, (draft) => syncInto(draft, next.doc));
    if (p && next.source !== undefined) this.previewTexts.set(p, next.source);
    return p;
  }

  private async previewRecipe(label: string, origin: TransactionOrigin, recipe: (draft: Draft<ModelDocument>) => void): Promise<DocumentPreview | null> {
    this.clearPreview();
    const hp = this.history.preview(label, origin, recipe);
    if (!hp) return null;
    const gen = ++this.previewGen;
    // While a preview is computed, the document must not change under it (the write-back waits for this).
    this.previewBusy++;
    let run: RegenRun;
    try {
      run = await this.regen.regenerate(hp.next, {
        generation: gen,
        dryRun: true,
        isCurrent: () => gen === this.previewGen,
      });
    } finally {
      this.previewBusy--;
    }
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
    const before = this.readableSource();
    this.history.commit(hp);
    const source = this.previewTexts.get(p);
    if (source !== undefined) this.text = { source, doc: null };
    this.texts.set(hp.transaction, { before, after: null });
    this.clearPreview();
    return this.changed('commit');
  }

  discard(previewId: string): void {
    if (this.activePreview?.id === previewId) this.clearPreview();
  }

  async undo(): Promise<RegenRun | null> {
    this.assertLive();
    const now = this.readableSource();
    const t = this.history.undo();
    if (!t) return null;
    const kept = this.texts.get(t);
    this.texts.set(t, { before: kept?.before ?? null, after: now });
    if (kept?.before != null) this.text = { source: kept.before, doc: null };
    this.clearPreview();
    return this.changed('undo');
  }

  async redo(): Promise<RegenRun | null> {
    this.assertLive();
    const now = this.readableSource();
    const t = this.history.redo();
    if (!t) return null;
    const kept = this.texts.get(t);
    this.texts.set(t, { before: now, after: kept?.after ?? null });
    if (kept?.after != null) this.text = { source: kept.after, doc: null };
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
    this.solvedFor = { doc, run };
    this.adoptIfIdle();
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
    const { document, source } = parseProject(text);
    this.history = new DocumentHistory(document, this.historyLimit);
    this.text = source === undefined ? null : { source, doc: null };
    this.clearPreview();
    return this.changed('load');
  }

  /** The model as a saved file: its program, with the solved places of the last complete run (no step, no change to the store). */
  serialize(savedAt: string): string {
    const doc = this.savedView();
    return serializeProject(doc, savedAt, doc === this.history.doc ? this.readableSource() : (this.text?.source ?? null));
  }

  private savedView(): ModelDocument {
    const doc = this.history.doc;
    const s = this.solvedFor;
    return s && s.doc === doc ? writeSolvedSketches(doc, s.run.current) : doc;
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
    this.adoptIfIdle();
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
    this.solvedFor = { doc, run };
    this.adoptIfIdle();
    this.emit({ type: 'result', revision, run });
    return run;
  }

  private emit(event: StoreEvent): void {
    for (const l of [...this.listeners]) l(event);
  }
}

/**
 * Safe boundary between model-proposed operations and the CAD document.
 * Operations are explicit app-owned functions; the model can only provide
 * JSON arguments that pass the shared @cad/ai schema validator.
 */
import { ToolRegistry, type JsonValue, type ToolDef } from '@cad/ai';
import type { ModelDocument } from '@cad/document';
import type { ModellingController, PreviewOutcome } from '../../modelling/modelling-controller';

export interface CadOperation {
  readonly definition: ToolDef;
  /** Creates a proposed document change. This function must not mutate the live document. */
  prepare(input: JsonValue, document: ModelDocument): { readonly label: string; readonly summary: string; readonly change: (doc: ModelDocument) => ModelDocument };
}
export interface CadReadOperation {
  readonly definition: ToolDef;
  /** Read-only inspection. It may return data but cannot change the document. */
  inspect(input: JsonValue, document: ModelDocument): string;
}

export type CadPrepareResult =
  | { readonly ok: true; readonly previewId: string; readonly label: string; readonly summary: string; readonly status: 'ok' | 'failed' }
  | { readonly ok: false; readonly message: string };

/** One pending operation at a time; confirmation commits exactly the preview that was shown. */
export class CadToolBridge {
  private readonly registry = new ToolRegistry();
  private readonly operations = new Map<string, CadOperation>();
  private readonly readers = new Map<string, CadReadOperation>();
  private pending: { readonly id: string; readonly revision: number; readonly label: string; readonly summary: string } | null = null;
  private busy = false;

  constructor(private readonly modelling: ModellingController) {}

  register(operation: CadOperation): void {
    this.registry.register(operation.definition);
    this.operations.set(operation.definition.name, operation);
  }

  registerRead(operation: CadReadOperation): void {
    this.registry.register(operation.definition);
    this.readers.set(operation.definition.name, operation);
  }

  definitions(): ToolDef[] { return this.registry.list(); }
  hasReadOperation(name: string): boolean { return this.readers.has(name); }
  hasChangeOperation(name: string): boolean { return this.operations.has(name); }

  inspect(name: string, input: JsonValue): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string } {
    const operation = this.readers.get(name);
    if (!operation) return { ok: false, message: `The read-only CAD operation "${name}" is not available.` };
    const checked = this.registry.validate(name, input);
    if (!checked.ok) return { ok: false, message: checked.issues.map((i) => `${i.path}: ${i.message}`).join('; ') };
    try { return { ok: true, text: operation.inspect(checked.input, this.modelling.getState().document) }; }
    catch (error) { return { ok: false, message: error instanceof Error ? error.message : 'The model could not be inspected.' }; }
  }

  async prepare(name: string, input: JsonValue): Promise<CadPrepareResult> {
    if (this.busy) return { ok: false, message: 'Another CAD operation is still running.' };
    if (this.pending) return { ok: false, message: 'Confirm or discard the current CAD preview first.' };
    const operation = this.operations.get(name);
    if (!operation) return { ok: false, message: `The CAD operation "${name}" is not available.` };
    const checked = this.registry.validate(name, input);
    if (!checked.ok) return { ok: false, message: checked.issues.map((i) => `${i.path}: ${i.message}`).join('; ') };
    this.busy = true;
    try {
      const before = this.modelling.getState();
      if (before.busy || before.preview) return { ok: false, message: 'The model is busy. Finish or cancel its current edit first.' };
      const plan = operation.prepare(checked.input, before.document);
      const outcome = await this.modelling.preview(plan.label, plan.change);
      if (outcome.status !== 'shown') return { ok: false, message: previewMessage(outcome) };
      const id = outcome.preview.id;
      this.pending = { id, revision: before.revision, label: plan.label, summary: plan.summary };
      return { ok: true, previewId: id, label: plan.label, summary: plan.summary, status: outcome.preview.status };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'The CAD operation could not be prepared.' };
    } finally {
      this.busy = false;
    }
  }

  async confirm(previewId: string): Promise<{ readonly ok: boolean; readonly message: string }> {
    const pending = this.pending;
    if (!pending || pending.id !== previewId) return { ok: false, message: 'That CAD preview is no longer current.' };
    const state = this.modelling.getState();
    if (state.revision !== pending.revision || state.preview?.id !== previewId) {
      this.pending = null;
      return { ok: false, message: 'The model changed after this preview. Prepare the operation again.' };
    }
    if (state.preview.status !== 'ok') return { ok: false, message: 'This preview has a CAD error. Discard it or change the request.' };
    this.busy = true;
    try {
      const result = await this.modelling.commitPreview();
      if (!result.ok) return { ok: false, message: result.message };
      this.pending = null;
      return { ok: true, message: `${pending.label} applied. ${pending.summary}` };
    } finally {
      this.busy = false;
    }
  }

  discard(previewId?: string): boolean {
    if (!this.pending || (previewId && this.pending.id !== previewId)) return false;
    this.modelling.discardPreview();
    this.pending = null;
    return true;
  }

  /** A committed operation uses the same document history as a manual edit. */
  undo(): Promise<boolean> { return this.modelling.undo(); }

  currentPreview(): Readonly<{ id: string; label: string; summary: string }> | null { return this.pending; }
}

function previewMessage(outcome: Exclude<PreviewOutcome, { status: 'shown' }>): string {
  switch (outcome.status) {
    case 'unchanged': return 'The CAD operation would not change the model.';
    case 'superseded': return 'A newer model preview replaced this operation.';
    case 'refused': return outcome.message;
  }
}

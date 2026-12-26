// The Export dialog (P2-03d, P2-05): format, part, and quality for STL and 3MF. Export waits for a rebuild in progress, never exports a
// model that is being rebuilt, asks before a failed feature's last good shape is exported, and can be cancelled while it
// writes. It is a modal box like the project dialogs: Escape closes it, Tab stays inside it, and its keys do not reach the
// shortcuts behind it.
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { partsList } from '@cad/engine/parts';
import { printerOf } from '../../print-check/printers';
import { printSettingsStore } from '../../print-check/print-settings';
import { modelling } from '../../modelling/runtime';
import { workspaceStore, useWorkspace } from '../../state/workspace-store';
import type { BuiltModel } from '../../modelling/modelling-types';
import {
  ExportError,
  QUALITY,
  exportFileName,
  exportPart,
  readBuiltModel,
  selectBodies,
  stlDeflection,
  type ExportChoice,
  type ExportFile,
  type ExportFormat,
  type StlQuality,
} from '../export-part';
import { downloadFile } from './download';
import './export.css';

const QUALITIES: readonly StlQuality[] = ['draft', 'normal', 'fine'];

type Phase =
  | { readonly kind: 'idle'; readonly notice?: string }
  | { readonly kind: 'exporting'; readonly stage: string }
  | { readonly kind: 'done'; readonly file: ExportFile }
  | { readonly kind: 'error'; readonly error: ExportError };

interface ExportDialogProps {
  readonly onClose: () => void;
}

/** Keeps Tab and Shift+Tab inside the box. */
function keepFocusInside(e: KeyboardEvent<HTMLElement>, root: HTMLElement | null): void {
  if (e.key !== 'Tab' || !root) return;
  const items = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)'));
  if (items.length === 0) return;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/** A length in mm with two significant figures, for the deflection note. */
function mm(value: number): string {
  return String(Number(value.toPrecision(2)));
}

const FORMAT_LABEL: Readonly<Record<ExportFormat, string>> = { stl: 'STL', step: 'STEP', '3mf': '3MF', glb: 'GLB', obj: 'OBJ' };

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ExportDialog({ onClose }: ExportDialogProps) {
  const state = useStore(modelling.store, (s) => s);
  const hidden = useWorkspace((s) => s.hiddenBodies);
  const mode = useWorkspace((s) => s.mode);
  const [format, setFormat] = useState<ExportFormat>('stl');
  const [quality, setQuality] = useState<StlQuality>('normal');
  /** Until the user chooses: the parts to print when they are laid out and some are bought, and else all. */
  const [chosenPart, setPartChoice] = useState<string | null>(null);
  const [chosenLay, setLay] = useState<boolean | null>(null);
  const bed = useStore(printSettingsStore, (s) => s.settings.bed);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const titleId = 'export-dialog-title';

  // The model as the dialog shows it. It is read from the controller on every store change, so it follows a rebuild.
  const model: BuiltModel = modelling.builtModel();
  const busy = state.busy;
  const made = useMemo(() => partsList(state.document, state.document.bodies, state.paramValues, state.looks).filter((p) => p.get === 'make').flatMap((p) => p.bodies.map((b) => b.id)), [state.document, state.paramValues, state.looks]);
  const someBought = model.bodies.some((b) => !made.includes(b.bodyId)) && made.length > 0;
  const forPrinter = format === 'stl' || format === '3mf';
  // One part stays as it is drawn unless asked; several are of no use to a printer until they lie side by side.
  const lay = forPrinter && (chosenLay ?? model.bodies.length > 1);
  const partChoice = chosenPart ?? (lay && someBought ? 'made' : 'visible');
  const choice: ExportChoice = {
    format,
    quality,
    part: partChoice === 'visible' ? { kind: 'visible' } : partChoice === 'made' ? { kind: 'made', bodyIds: made } : { kind: 'body', bodyId: partChoice },
    ...(lay ? { plate: bed } : {}),
  };

  // What the choice would export right now, or the reason it cannot.
  let readiness: { ok: true; deflection: number | null } | { ok: false; error: ExportError } = { ok: true, deflection: null };
  if (!busy) {
    try {
      const bodies = selectBodies(model, hidden, choice.part);
      readiness = { ok: true, deflection: format !== 'step' ? stlDeflection(quality, bodies.map((b) => b.bounds)) : null };
    } catch (e) {
      readiness = { ok: false, error: e instanceof ExportError ? e : new ExportError('EXPORT_FAILED', 'The export cannot be made.', 'export') };
    }
  }
  const failed = model.status === 'failed' && model.bodies.length > 0;
  const failedName = model.failure?.featureName ?? 'A feature';
  const exporting = phase.kind === 'exporting';
  const drawnThreads = state.document.features.filter((f) => f.kind === 'thread' && f.representation === 'drawn').length;
  const fileName = exportFileName(state.document.name, format);
  const sketchOpen = mode.kind === 'sketch';

  // The box takes the focus when it opens. The project menu returns the focus to its button when the box closes.
  useEffect(() => {
    boxRef.current?.querySelector<HTMLElement>('input[name="export-format"]:checked')?.focus();
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const close = (): void => {
    abortRef.current?.abort();
    onClose();
  };

  async function runExport(allowLastGood: boolean): Promise<void> {
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: 'exporting', stage: busy ? 'Waiting for the model to finish rebuilding…' : 'Reading the model…' });
    try {
      // The export waits for a rebuild that is running, and reads the model only once it has finished.
      const built = await readBuiltModel(modelling);
      if (controller.signal.aborted) return;
      const projectName = modelling.getState().document.name;
      const hiddenNow = workspaceStore.getState().hiddenBodies;
      setPhase({ kind: 'exporting', stage: `Writing the ${FORMAT_LABEL[format]} file…` });
      const file = await exportPart({ model: built, projectName, hiddenBodies: hiddenNow, colours: new Map([...modelling.getState().looks].flatMap(([id, l]) => (l.color ? [[id, l.color] as const] : []))) }, choice, { signal: controller.signal, allowLastGood });
      if (controller.signal.aborted) return;
      downloadFile(file);
      setPhase({ kind: 'done', file });
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof ExportError && e.code === 'CANCELLED') {
        setPhase({ kind: 'idle', notice: 'Export cancelled. Nothing was downloaded.' });
        return;
      }
      setPhase({ kind: 'error', error: e instanceof ExportError ? e : new ExportError('EXPORT_FAILED', 'The export failed.', 'export') });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    if (exporting) return;
    // The last good shape is exported only when the box offered it, that is, when the user chose it by pressing this button.
    void runExport(needsDecision);
  }

  /** The footer's one button: it cancels a running export, and closes the dialog otherwise. */
  function cancelOrClose(): void {
    if (!exporting) {
      close();
      return;
    }
    abortRef.current?.abort();
    setPhase({ kind: 'idle', notice: 'Export cancelled. Nothing was downloaded.' });
  }

  // The decision after a failed feature: the user chooses to export the last good shape. Shown as the Export button's label.
  const needsDecision = failed && !exporting;
  const submitLabel = needsDecision ? 'Export last good shape' : 'Export';
  const submitDisabled = !busy && !readiness.ok && !needsDecision;

  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="dialog project-dialog export-dialog"
        data-testid="export-dialog"
        onKeyDown={(e) => {
          // Keys typed here belong to the dialog. Shortcuts behind it do not fire.
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            close();
            return;
          }
          keepFocusInside(e, boxRef.current);
        }}
      >
        <header className="dialog-header">
          <h2 id={titleId}>Export part</h2>
          <button type="button" className="icon-only" aria-label="Close export" onClick={close} data-testid="export-close">
            ×
          </button>
        </header>
        <form className="export-form" onSubmit={onSubmit} data-testid="export-form">
          <div className="dialog-body export-body">
            <fieldset className="export-group">
              <legend>Format</legend>
              <div className="export-choices">
                <label className="op-choice">
                  <input
                    type="radio"
                    name="export-format"
                    value="stl"
                    checked={format === 'stl'}
                    onChange={() => setFormat('stl')}
                    data-testid="export-format-stl"
                  />
                  STL, for 3D printing
                </label>
                <label className="op-choice">
                  <input
                    type="radio"
                    name="export-format"
                    value="step"
                    checked={format === 'step'}
                    onChange={() => setFormat('step')}
                    data-testid="export-format-step"
                  />
                  STEP, for other CAD programs
                </label>
                <label className="op-choice">
                  <input
                    type="radio"
                    name="export-format"
                    value="3mf"
                    checked={format === '3mf'}
                    onChange={() => setFormat('3mf')}
                    data-testid="export-format-3mf"
                  />
                  3MF, for slicers and 3D printing software
                </label>
                <label className="op-choice">
                  <input
                    type="radio"
                    name="export-format"
                    value="glb"
                    checked={format === 'glb'}
                    onChange={() => setFormat('glb')}
                    data-testid="export-format-glb"
                  />
                  GLB, for web viewers and game engines
                </label>
                <label className="op-choice">
                  <input
                    type="radio"
                    name="export-format"
                    value="obj"
                    checked={format === 'obj'}
                    onChange={() => setFormat('obj')}
                    data-testid="export-format-obj"
                  />
                  OBJ, for modelling and rendering tools
                </label>
              </div>
              {format === 'glb' ? (
                <p className="export-hint" data-testid="export-unit-note">
                  GLB is written in metres, with Y up, as glTF requires.
                </p>
              ) : null}
              {format === 'obj' ? (
                <p className="export-hint" data-testid="export-unit-note">
                  OBJ has no unit field, so its numbers are millimetres, with Z up, as in the model.
                </p>
              ) : null}
            </fieldset>

            <label className="export-field">
              <span className="dialog-label">Part</span>
              <select
                className="dialog-input"
                value={partChoice}
                disabled={model.bodies.length === 0}
                onChange={(e) => setPartChoice(e.target.value)}
                data-testid="export-part-select"
              >
                {someBought ? <option value="made">Parts to print, without what you buy</option> : null}
                <option value="visible">All visible parts</option>
                {model.bodies.map((b) => (
                  <option key={b.bodyId} value={b.bodyId}>
                    {b.name}
                    {hidden.includes(b.bodyId) ? ' (hidden)' : ''}
                  </option>
                ))}
              </select>
            </label>

            {forPrinter ? (
              <div>
                <label className="op-choice">
                  <input type="checkbox" checked={lay} onChange={(e) => setLay(e.target.checked)} data-testid="export-lay" />
                  Lay out for printing
                </label>
                <p className="export-hint">
                  Each part lies the way up it prints best, side by side on a plate of {bed.x} × {bed.y} mm{printerOf(bed) ? ` (${printerOf(bed)!.name})` : ''}. What does not fit goes on a next plate beside it. Choose your printer in Print check.
                </p>
              </div>
            ) : null}

            {format !== 'step' ? (
              <fieldset className="export-group">
                <legend>Quality</legend>
                <div className="export-choices">
                  {QUALITIES.map((q) => (
                    <label key={q} className="op-choice">
                      <input
                        type="radio"
                        name="export-quality"
                        value={q}
                        checked={quality === q}
                            onChange={() => setQuality(q)}
                        data-testid={`export-quality-${q}`}
                      />
                      {QUALITY[q].label}
                      {q === 'normal' ? ' (default)' : ''}
                    </label>
                  ))}
                </div>
                {readiness.ok && readiness.deflection !== null ? (
                  <p className="export-hint" data-testid="export-deflection">
                    Deflection {mm(readiness.deflection)} mm and {Math.round((QUALITY[quality].angular * 180) / Math.PI)}° between facets, scaled to the part.
                  </p>
                ) : null}
              </fieldset>
            ) : null}

            <p className="export-file" data-testid="export-file-name">
              File: {fileName}
            </p>

            {drawnThreads > 0 ? (
              <p className="export-note" role="note" data-testid="export-drawn-thread-note">
                {drawnThreads === 1 ? 'A drawn thread is not in the file: the solid is exported as it is.' : `${drawnThreads} drawn threads are not in the file: the solid is exported as it is.`}
              </p>
            ) : null}

            {sketchOpen ? (
              <p className="export-note" role="note" data-testid="export-sketch-note">
                A sketch is open. The open sketch is not part of the export; only the bodies are exported.
              </p>
            ) : null}

            {busy && !exporting ? (
              <p className="export-note" role="status" data-testid="export-rebuilding">
                The model is still rebuilding. The export waits for it, then uses the new model.
              </p>
            ) : null}

            {!busy && !readiness.ok && !needsDecision ? (
              <p className="export-note is-warn" role="status" data-testid="export-blocked">
                {readiness.error.message}
              </p>
            ) : null}

            {needsDecision ? (
              <div className="export-notice is-warn" role="alert" data-testid="export-failed-decision">
                <p>
                  <strong>{failedName}</strong> failed. The shape on screen is the last good one, from before it. Export that shape, or cancel and fix the feature.
                </p>
                {model.failure?.likelyCause ? <p className="export-cause">Likely cause: {model.failure.likelyCause}</p> : null}
              </div>
            ) : null}

            {phase.kind === 'exporting' ? (
              <div className="export-progress" role="status" data-testid="export-progress">
                <div className="export-progress-bar" aria-hidden="true" />
                <span>{phase.stage}</span>
              </div>
            ) : null}

            {phase.kind === 'done' ? (
              <p className="export-note is-ok" role="status" data-testid="export-done">
                Downloaded {phase.file.name} ({sizeText(phase.file.bytes.byteLength)}).
              </p>
            ) : null}

            {phase.kind === 'idle' && phase.notice ? (
              <p className="export-note" role="status" data-testid="export-notice">
                {phase.notice}
              </p>
            ) : null}

            {phase.kind === 'error' && phase.error.code !== 'FEATURE_FAILED' ? (
              <div className="export-notice is-error" role="alert" data-testid="export-error">
                <p>{phase.error.message}</p>
                {phase.error.likelyCause ? <p className="export-cause">Likely cause: {phase.error.likelyCause}</p> : null}
              </div>
            ) : null}
          </div>

          {/* One button on the left, whose label and action change, so the focus stays on it while an export runs. */}
          <footer className="dialog-footer">
            <button type="button" className="btn" onClick={cancelOrClose} data-testid="export-cancel">
              {exporting ? 'Cancel export' : 'Close'}
            </button>
            <span className="footer-spacer" />
            <button type="submit" className="btn is-primary" disabled={submitDisabled} data-testid="export-submit">
              {submitLabel}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}

// The Check for 3D printing panel (P7-05). It floats over the view, so the marks stay visible and the list can move the view to
// each place. It holds the choices (part, up direction, printer), shows progress with a cancel, and lists every problem with
// a button that shows it. A check that finds nothing says "No problem found" and lists what it measured and what it cannot
// prove. It is not a modal: the view and the rest of the app stay usable.
import { useEffect, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { LAID } from '@cad/engine/way-up';
import { modelling } from '../modelling/runtime';
import { useWorkspace } from '../state/workspace-store';
import {
  bodiesFor,
  cancelPrintCheck,
  closePrintCheck,
  isStale,
  jumpToPlace,
  printCheckStore,
  runPrintCheckNow,
  setPrintScope,
  setPrintUp,
  type PrintScope,
} from './print-check-controller';
import { PRINT_LIMITS, printSettingsStore } from './print-settings';
import { FILAMENTS, PRINTERS, printerOf } from './printers';
import { PRINT_CHECK_LIMITS, UP_AXES, round, verdictOf, type PartPrintReport, type Problem, type UpAxis } from './print-checks';
import type { PrintSettings } from './print-checks';
import './print-check.css';

const numberInput = (label: string, value: number, onValue: (v: number) => void, testId: string, unit: string) => (
  <label className="print-field">
    <span>{label}</span>
    <span className="print-field-row">
      <input
        type="number"
        inputMode="decimal"
        step="any"
        className="dialog-input"
        value={value}
        data-testid={testId}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onValue(v);
        }}
      />
      <span className="print-unit">{unit}</span>
    </span>
  </label>
);

function sizeLine(r: PartPrintReport): string {
  const [x, y, z] = r.size;
  return `${round(x)} × ${round(y)} × ${round(z)} mm. Height ${round(r.height)} mm, footprint ${round(r.footprint[0])} × ${round(r.footprint[1])} mm.`;
}

function measuredLine(r: PartPrintReport): string {
  const parts = [
    r.lumps === 1 ? 'One piece' : `${r.lumps} separate pieces`,
    r.boundaryEdges === 0 && r.nonManifoldEdges === 0 ? 'closed' : 'not closed',
    `${round(r.overhangArea)} mm² of overhang`,
    `${round(r.bedArea)} mm² on the bed`,
    r.minWall !== null ? `thinnest wall found ${round(r.minWall, 2)} mm` : 'no wall sampled',
  ];
  return parts.join(', ') + '.';
}

function ProblemItem({ problem }: { problem: Problem }) {
  return (
    <li className={`print-problem is-${problem.kind}`} data-testid="print-check-problem" data-kind={problem.kind}>
      <span>{problem.text}</span>
      {problem.at ? (
        <button
          type="button"
          className="btn print-show"
          data-testid="print-check-jump"
          aria-label={`Show ${problem.kind === 'wall' ? 'the thin wall' : problem.kind === 'hole' ? 'the small hole' : 'the overhang'} in the view`}
          onClick={() => jumpToPlace(problem.at!)}
        >
          Show in view
        </button>
      ) : null}
    </li>
  );
}

function PartReportView({ report }: { report: PartPrintReport }) {
  return (
    <section className="print-part" data-testid="print-check-part" aria-label={`Check of ${report.name}`}>
      <h3>{report.name}</h3>
      <p className="print-verdict" data-testid="print-check-verdict">
        {verdictOf(report)}
      </p>
      {report.problems.length > 0 ? (
        <ul className="print-problems">
          {report.problems.map((p, i) => (
            <ProblemItem key={`${p.kind}-${i}`} problem={p} />
          ))}
        </ul>
      ) : (
        <p className="print-note" data-testid="print-check-clean">
          No problem found in the checks that were run. This is not a proof that the part prints well.
        </p>
      )}
      {report.better ? (
        <p className="print-note" data-testid="print-check-better">
          Prints better {LAID[report.better.up]}: {round(report.better.overhang, 0)} mm² of overhang in place of {round(report.overhangArea, 0)}. Turn it like that in your slicer.{' '}
          <button
            type="button"
            className="btn print-show"
            data-testid="print-check-use-better"
            onClick={() => {
              setPrintScope({ kind: 'body', bodyId: report.bodyId });
              setPrintUp(report.better!.up);
              void runPrintCheckNow();
            }}
          >
            Check it that way
          </button>
        </p>
      ) : null}
      <p className="print-measure">{sizeLine(report)}</p>
      <p className="print-measure">{measuredLine(report)}</p>
    </section>
  );
}

export function PrintCheckPanel() {
  const state = useStore(printCheckStore, (s) => s);
  const settings: PrintSettings = useStore(printSettingsStore, (s) => s.settings);
  // Re-read on every model change, so a stale result is said to be stale.
  useStore(modelling.store, (s) => s.busy);
  const hidden = useWorkspace((s) => s.hiddenBodies);
  const built = modelling.builtModel();
  const bodies = built.bodies;

  useEffect(() => {
    return () => {
      cancelPrintCheck();
    };
  }, []);

  if (!state.open) return null;

  const stale = isStale(state);
  const running = state.status === 'running';
  const scopeValue = state.scope.kind === 'visible' ? 'visible' : state.scope.bodyId;
  let scopeError: string | null = null;
  try {
    bodiesFor(state.scope, built, hidden);
  } catch (e) {
    scopeError = e instanceof Error ? e.message : 'Nothing to check.';
  }

  const onScope = (value: string) => {
    const scope: PrintScope = value === 'visible' ? { kind: 'visible' } : { kind: 'body', bodyId: value };
    setPrintScope(scope);
    void runPrintCheckNow();
  };

  const changeSettings = (next: PrintSettings) => {
    printSettingsStore.getState().set(next);
    if (state.status === 'done' || state.status === 'failed' || state.status === 'cancelled') void runPrintCheckNow();
  };

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePrintCheck();
    }
  };

  return (
    <div className="print-panel" role="dialog" aria-label="Check for 3D printing" data-testid="print-check-panel" onKeyDown={onKey}>
      <header className="print-header">
        <h2>Check for 3D printing</h2>
        <button type="button" className="icon-only" aria-label="Close print check" data-testid="print-check-close" onClick={() => closePrintCheck()}>
          ×
        </button>
      </header>

      <div className="print-body">
        <label className="print-field">
          <span>Part</span>
          <select className="dialog-input" value={scopeValue} onChange={(e) => onScope(e.target.value)} data-testid="print-check-part-select">
            <option value="visible">All visible parts</option>
            {bodies.map((b) => (
              <option key={b.bodyId} value={b.bodyId}>
                {b.name}
                {hidden.includes(b.bodyId) ? ' (hidden)' : ''}
              </option>
            ))}
          </select>
        </label>

        <label className="print-field">
          <span>Up direction</span>
          <select
            className="dialog-input"
            value={state.up}
            onChange={(e) => {
              setPrintUp(e.target.value as UpAxis);
              void runPrintCheckNow();
            }}
            data-testid="print-check-up"
          >
            {UP_AXES.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>

        <label className="print-field">
          <span>Printer</span>
          <select
            className="dialog-input"
            value={printerOf(settings.bed)?.id ?? ''}
            onChange={(e) => {
              const chosen = PRINTERS.find((p) => p.id === e.target.value);
              if (chosen) changeSettings({ ...settings, bed: chosen.bed });
            }}
            data-testid="print-check-printer-select"
          >
            {PRINTERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {printerOf(settings.bed) ? null : <option value="">Another printer</option>}
          </select>
        </label>

        <label className="print-field">
          <span>Filament</span>
          <select className="dialog-input" value={settings.filament} onChange={(e) => changeSettings({ ...settings, filament: e.target.value })} data-testid="print-check-filament">
            {FILAMENTS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>

        <details className="print-printer" data-testid="print-check-printer">
          <summary>
            Sizes: {settings.bed.x} × {settings.bed.y} × {settings.bed.z} mm
          </summary>
          <p className="print-note">For a printer that is not in the list, type its sizes. The assistant designs for this printer and filament too. This is kept in this browser, not in the project file.</p>
          {numberInput('Bed X', settings.bed.x, (v) => changeSettings({ ...settings, bed: { ...settings.bed, x: v } }), 'print-bed-x', 'mm')}
          {numberInput('Bed Y', settings.bed.y, (v) => changeSettings({ ...settings, bed: { ...settings.bed, y: v } }), 'print-bed-y', 'mm')}
          {numberInput('Bed height', settings.bed.z, (v) => changeSettings({ ...settings, bed: { ...settings.bed, z: v } }), 'print-bed-z', 'mm')}
          {numberInput('Thinnest wall', settings.minWall, (v) => changeSettings({ ...settings, minWall: v }), 'print-min-wall', 'mm')}
          {numberInput('Smallest hole', settings.minHole, (v) => changeSettings({ ...settings, minHole: v }), 'print-min-hole', 'mm')}
          <p className="print-note">
            Walls: {PRINT_LIMITS.minWall.min} to {PRINT_LIMITS.minWall.max} mm. Holes: {PRINT_LIMITS.minHole.min} to {PRINT_LIMITS.minHole.max} mm. Bed: {PRINT_LIMITS.bed.min} to{' '}
            {PRINT_LIMITS.bed.max} mm. Other values are refused.
          </p>
        </details>

        <div className="print-actions">
          {running ? (
            <button type="button" className="btn" onClick={() => cancelPrintCheck()} data-testid="print-check-cancel">
              Cancel check
            </button>
          ) : (
            <button type="button" className="btn is-primary" onClick={() => void runPrintCheckNow()} disabled={scopeError !== null} data-testid="print-check-run">
              Check again
            </button>
          )}
        </div>

        {state.progress && running ? (
          <div className="print-progress" role="status" data-testid="print-check-progress">
            <div className="print-progress-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(state.progress.fraction * 100)}%` }} />
            </div>
            <span>{state.progress.stage}</span>
          </div>
        ) : null}

        {scopeError ? <p className="print-note is-warn">{scopeError}</p> : null}
        {state.status === 'cancelled' ? <p className="print-note" role="status">The check was cancelled. Nothing was changed.</p> : null}
        {state.failure ? (
          <div className="print-notice is-error" role="alert" data-testid="print-check-failure">
            <p>{state.failure.message}</p>
            {state.failure.likelyCause ? <p className="print-cause">Likely cause: {state.failure.likelyCause}</p> : null}
          </div>
        ) : null}
        {stale ? (
          <p className="print-note is-warn" role="status" data-testid="print-check-stale">
            The model changed since this check. Check again to see the current part.
          </p>
        ) : null}

        {state.status === 'done' ? (
          <div className="print-results" data-testid="print-check-results">
            {state.reports.map((r) => (
              <PartReportView key={r.bodyId} report={r} />
            ))}
          </div>
        ) : null}

        <details className="print-limits" data-testid="print-check-limits">
          <summary>What these checks do not prove</summary>
          <ul>
            {PRINT_CHECK_LIMITS.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </details>
      </div>
    </div>
  );
}

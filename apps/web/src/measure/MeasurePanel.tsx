// The Measure section of the Properties panel: the values of each pick, the distance or angle between two picks, and a
// copy button for each value. Read-only. Shown while Measure is on or has picks.
import { useStore } from 'zustand';
import { measureStore, type MeasurePick } from './measure-store';
import { stopMeasure } from './measure-controller';
import { copyReadout, showReadout } from './measure-format';
import type { Readout } from '@cad/document';

export function MeasurePanel() {
  const active = useStore(measureStore, (s) => s.active);
  const picks = useStore(measureStore, (s) => s.picks);
  const relation = useStore(measureStore, (s) => s.relation);
  const relationMessage = useStore(measureStore, (s) => s.relationMessage);
  if (!active && picks.length === 0) return null;

  return (
    <section className="measure-panel" aria-label="Measure" data-testid="measure-panel">
      <header className="measure-head">
        <h3 className="measure-title">Measure</h3>
        <button type="button" className="btn btn-quiet" onClick={() => stopMeasure()} data-testid="measure-stop">
          Stop
        </button>
      </header>
      {picks.length === 0 ? (
        <p className="field-hint" data-testid="measure-empty">
          Click a face, an edge or a vertex in the view. Click a second one for a distance or an angle. Escape leaves.
        </p>
      ) : null}
      {picks.map((p, i) => (
        <PickBlock key={p.id} pick={p} n={i + 1} />
      ))}
      {relation ? (
        <Rows testId="measure-relation" heading="Between them" readouts={relation.readouts} />
      ) : relationMessage ? (
        <p className="field-hint" data-testid="measure-relation-none">
          {relationMessage}
        </p>
      ) : null}
    </section>
  );
}

function PickBlock({ pick, n }: { pick: MeasurePick; n: number }) {
  const what = pick.kind === 'face' ? 'Face' : pick.kind === 'edge' ? 'Edge' : 'Vertex';
  return (
    <div className="measure-pick" data-testid={`measure-pick-${n}`} data-kind={pick.kind}>
      <h4 className="measure-heading">
        {what} {n} · {pick.bodyName}
      </h4>
      {pick.status === 'loading' ? <p className="field-hint">Measuring...</p> : null}
      {pick.status === 'error' ? (
        <p className="dialog-error" role="alert" data-testid="measure-error">
          {pick.message}
        </p>
      ) : null}
      {pick.status === 'ready' ? <Rows testId="measure-values" readouts={pick.readouts} /> : null}
    </div>
  );
}

function Rows({ testId, heading, readouts }: { testId: string; heading?: string; readouts: readonly Readout[] }) {
  return (
    <div className="measure-rows" data-testid={testId}>
      {heading ? <h4 className="measure-heading">{heading}</h4> : null}
      {readouts.map((r) => (
        <Row key={r.label} readout={r} />
      ))}
      {readouts.some((r) => r.drawn) ? <p className="field-hint">The value marked "drawn" is the one drawn in the view.</p> : null}
    </div>
  );
}

function Row({ readout }: { readout: Readout }) {
  const shown = showReadout(readout);
  return (
    <div className="measure-row" data-testid="measure-row" data-label={readout.label}>
      <span className="measure-label">
        {readout.label}
        {readout.drawn ? <span className="measure-tag"> drawn</span> : null}
      </span>
      <span className="measure-value" data-testid="measure-value">
        {shown}
      </span>
      <button
        type="button"
        className="btn btn-quiet measure-copy"
        aria-label={`Copy ${readout.label}`}
        title={`Copy ${readout.label}`}
        onClick={() => void navigator.clipboard?.writeText(copyReadout(readout))}
        data-testid="measure-copy"
      >
        Copy
      </button>
    </div>
  );
}

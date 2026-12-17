// The hint shown in the viewport while Measure is on and nothing is picked yet. It sits where the sketch start shows its
// prompt (the top left of the viewport), in the same box.
import { useStore } from 'zustand';
import { measureStore } from './measure-store';

export const MEASURE_HINT = 'Click a face, edge or point to measure it. Esc to stop.';

export function MeasureHint() {
  const active = useStore(measureStore, (s) => s.active);
  const picks = useStore(measureStore, (s) => s.picks.length);
  if (!active || picks > 0) return null;
  return (
    <div className="sketch-box measure-hint" role="status" data-testid="measure-hint">
      <p className="sketch-box-prompt">{MEASURE_HINT}</p>
    </div>
  );
}

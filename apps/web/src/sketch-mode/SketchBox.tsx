// The sketch box at the top left of the viewport (UI_LAYOUT, "Starting and finishing a sketch"): name, plane, status,
// Finish (tick) and Cancel (cross). While waiting for a plane it shows the prompt and Cancel.
import { useSyncExternalStore } from 'react';
import { sketchMode } from './index';
import { Icon } from '../ui/Icon';
import { TextProperties } from './TextProperties';
import './sketch-mode.css';

function Tick() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SketchBox() {
  const s = useSyncExternalStore(sketchMode.subscribe, sketchMode.getState);
  if (s.phase === 'idle' && !s.message) return null;
  const picking = s.phase === 'picking';
  return (
    <div className="sketch-box" role="dialog" aria-label={picking ? 'Choose a plane' : `Sketch ${s.name}`} data-testid="sketch-box" data-phase={s.phase}>
      {picking ? (
        <p className="sketch-box-prompt" data-testid="sketch-pick-prompt">
          {s.message}
        </p>
      ) : (
        <>
          <div className="sketch-box-head">
            <span className="sketch-box-name" data-testid="sketch-name">{s.name}</span>
            <span className="sketch-box-plane" data-testid="sketch-plane">{s.planeLabel}</span>
            <button
              type="button"
              className="btn btn-primary sketch-box-finish"
              data-testid="sketch-finish"
              aria-label="Finish sketch"
              title="Finish sketch (Enter)"
              disabled={s.finishing}
              onClick={() => void sketchMode.finish()}
            >
              <Tick />
              Finish
            </button>
          </div>
          <p className={`sketch-box-status tone-${s.statusTone}`} data-testid="sketch-status">
            {s.finishing ? 'Finishing' : s.status}
          </p>
          {s.selectedText ? (
            <TextProperties key={s.selectedText.id} text={s.selectedText} />
          ) : null}
          {s.toolHint ? (
            <p className="sketch-box-hint" data-testid="sketch-box-hint">
              {s.toolHint}
            </p>
          ) : null}
        </>
      )}
      {s.message && !picking ? (
        <p className={`sketch-box-message ${s.messageTone === 'error' ? 'is-error' : ''}`} role={s.messageTone === 'error' ? 'alert' : 'status'} data-testid="sketch-message">
          {s.message}
        </p>
      ) : null}
      <button
        type="button"
        className="btn sketch-box-cancel"
        data-testid="sketch-cancel"
        aria-label={picking ? 'Cancel plane choice' : 'Cancel sketch'}
        title={picking ? 'Cancel (Esc)' : 'Cancel sketch (discards it)'}
        onClick={() => sketchMode.cancel()}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

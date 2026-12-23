// The sketch box at the top left of the viewport (UI_LAYOUT, "Starting and finishing a sketch"): name, plane, status,
// Finish (tick) and Cancel (cross). While waiting for a plane it shows the prompt and Cancel.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { sketchMode } from './index';
import { Icon } from '../ui/Icon';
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
  const [draft, setDraft] = useState({ value: '', height: '10', rotation: '0' });
  useEffect(() => setDraft({ value: s.selectedText?.value ?? '', height: String(s.selectedText?.height ?? 10), rotation: String((s.selectedText?.rotation ?? 0) * 180 / Math.PI) }), [s.selectedText?.id]);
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
            <div className="sketch-text-properties" role="group" aria-label="Text properties">
              <label>Text<input aria-label="Text value" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} onBlur={() => sketchMode.editSelectedText({ value: draft.value, height: Number(draft.height), rotation: Number(draft.rotation) * Math.PI / 180 })} /></label>
              <div className="sketch-text-property-row">
                <label>Height (mm)<input aria-label="Text height" inputMode="decimal" value={draft.height} onChange={(e) => setDraft({ ...draft, height: e.target.value })} onBlur={() => sketchMode.editSelectedText({ value: draft.value, height: Number(draft.height), rotation: Number(draft.rotation) * Math.PI / 180 })} /></label>
                <label>Rotation (°)<input aria-label="Text rotation" inputMode="decimal" value={draft.rotation} onChange={(e) => setDraft({ ...draft, rotation: e.target.value })} onBlur={() => sketchMode.editSelectedText({ value: draft.value, height: Number(draft.height), rotation: Number(draft.rotation) * Math.PI / 180 })} /></label>
              </div>
              <span className="sketch-text-font">Font: {s.selectedText.font}</span>
            </div>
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

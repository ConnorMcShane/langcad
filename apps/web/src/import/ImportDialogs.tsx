// The Import dialogs: the file input, the STL units question, the progress line with Cancel, and refusals in words.
import { useStore } from 'zustand';
import type { ImportPhase } from '@cad/kernel';
import { modelling } from '../modelling/runtime';
import { IMPORT_ACCEPT, STL_UNIT_CHOICES } from './import-flow';
import { confirmStlUnits, dismissNotice, dismissPendingStl, importUi, onPickerChange } from './import-state';
import { useState } from 'react';
import './import.css';

const PHASE_TEXT: Record<ImportPhase, string> = {
  reading: 'Reading the file',
  faces: 'Making faces',
  sewing: 'Sewing the mesh into solids',
  checking: 'Checking the solids',
  describing: 'Describing the parts',
};

export function ImportDialogs() {
  const ui = useStore(importUi);
  const progress = useStore(modelling.store, (s) => s.importProgress);
  return (
    <>
      <input
        type="file"
        accept={IMPORT_ACCEPT}
        hidden
        data-testid="import-file-input"
        onChange={(e) => void onPickerChange(e.currentTarget)}
      />
      {progress || ui.busy ? (
        <div role="status" className="import-progress" data-testid="import-progress">
          <span>{progress ? `${PHASE_TEXT[progress.phase]}${progress.detail ? ` (${progress.detail})` : ''}…` : 'Adding the file to the model…'}</span>
          <button type="button" onClick={() => modelling.cancelRebuild()} data-testid="import-cancel">
            Cancel
          </button>
        </div>
      ) : null}
      {ui.pending ? <StlUnitsDialog fileName={ui.pending.fileName} /> : null}
      {ui.notice ? (
        <div role="alert" className="import-notice" data-testid="import-notice">
          <span>{ui.notice}</span>
          <button type="button" onClick={dismissNotice}>
            Dismiss
          </button>
        </div>
      ) : null}
    </>
  );
}

function StlUnitsDialog({ fileName }: { fileName: string }) {
  const [units, setUnits] = useState<'mm' | 'cm' | 'm' | 'in'>('mm');
  return (
    <div className="import-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-units-title"
        className="import-dialog"
        data-testid="import-units-dialog"
        onKeyDown={(e) => {
          if (e.key === 'Escape') dismissPendingStl();
        }}
      >
        <h2 id="import-units-title">Import {fileName}</h2>
        <p className="muted">STL files do not say what unit they are in. Choose the unit the coordinates are in.</p>
        <fieldset className="import-units">
          <legend>Units</legend>
          {STL_UNIT_CHOICES.map((choice) => (
            <label key={choice.value}>
              <input type="radio" name="stl-units" value={choice.value} checked={units === choice.value} onChange={() => setUnits(choice.value)} />
              {choice.label}
            </label>
          ))}
        </fieldset>
        <div className="import-actions">
          <button type="button" onClick={dismissPendingStl} data-testid="import-stl-cancel">
            Cancel
          </button>
          <button type="button" className="primary" onClick={() => void confirmStlUnits(units)} data-testid="import-stl-confirm">
            Import
          </button>
        </div>
      </div>
    </div>
  );
}
